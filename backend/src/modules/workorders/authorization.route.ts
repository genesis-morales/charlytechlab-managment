import type { FastifyInstance } from 'fastify'
import { Prisma, type WorkAuthorizationKind } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { nonNegativeMoney } from '../../lib/validation'
import { runOperation } from '../../lib/operation'
import { completeQuoteAcceptance, latestIssued, receptionReady } from '../quotes/issued-quote'
import { digest, intakeActor } from './intake'

const identifier = z.string().min(1).max(128)
const written = z.object({
  channel: z.enum(['WHATSAPP', 'EMAIL', 'SIGNED']),
  acceptedAt: z.iso.datetime({ offset: true }),
  acceptedByRef: z.string().trim().min(1).max(200),
  evidenceReference: z.string().trim().min(1).max(300),
  writtenText: z.string().trim().min(3).max(6000),
})
const authorizationSchema = z.discriminatedUnion('kind', [
  written.extend({ kind: z.literal('DIAGNOSIS'), description: z.string().trim().min(1).max(500), feeCRC: nonNegativeMoney }).strict(),
  written.extend({ kind: z.literal('INTERVENTION'), quoteVersionId: identifier }).strict(),
  written.extend({ kind: z.literal('PURCHASE'), quoteVersionId: identifier, purchaseServiceId: identifier }).strict(),
])
const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict()
type UnitParams = { id: string; wodId: string }
type EntryParams = UnitParams & { authorizationId: string }
const base = '/:id/devices/:wodId/authorizations'

const obligationFields = {
  include: { version: { select: { id: true, issuedAt: true, acceptThrough: true, sealedAt: true } },
    quote: { select: { id: true, number: true, status: true } } },
} satisfies Prisma.QuoteVersionUnitDefaultArgs
const authorizedQuotationStates = ['SENT', 'AWAITING_APPROVAL', 'APPROVED']

async function currentObligation(db: Prisma.TransactionClient, obligation: Prisma.QuoteVersionUnitGetPayload<typeof obligationFields>) {
  return authorizedQuotationStates.includes(obligation.quote.status) && obligation.version.sealedAt !== null &&
    (await latestIssued(db, obligation.quoteId))?.id === obligation.quoteVersionId
}

export async function requireAuthorization(
  db: Prisma.TransactionClient, orderId: string, unitId: string, actor: string, kind: WorkAuthorizationKind, authorizationId?: string,
) {
  await receptionReady(db, orderId, unitId, actor)
  if (!authorizationId) throw new AppError(422, 'Seleccioná la autorización escrita para esta operación')
  const authorization = await db.workAuthorization.findFirst({
    where: { id: authorizationId, workOrderDeviceId: unitId, kind, revocation: null },
    include: { obligation: obligationFields, purchaseService: true },
  })
  if (!authorization || (authorization.obligation && !await currentObligation(db, authorization.obligation))) {
    throw new AppError(422, 'La autorización correspondiente no está vigente para este equipo')
  }
  return authorization
}

export async function authorizationRoutes(app: FastifyInstance) {
  app.get<{ Params: UnitParams }>(base, async req => {
    const actor = intakeActor(req)
    const unit = await prisma.workOrderDevice.findFirst({
      where: { id: req.params.wodId, workOrderId: req.params.id, workflowVersion: 1,
        intakes: { some: { recordedById: actor } } }, select: { id: true },
    })
    if (!unit) throw new AppError(404, 'Equipo no disponible')
    const entries = await prisma.workAuthorization.findMany({
      where: { workOrderDeviceId: unit.id }, orderBy: { recordedAt: 'desc' },
      select: { id: true, kind: true, acceptedAt: true, channel: true, acceptedByRef: true, writtenText: true,
        evidenceReference: true, scopeSnapshot: true, revocation: { select: { reason: true, recordedAt: true } },
        obligation: obligationFields, purchaseService: { select: { id: true, description: true, subtotal: true } } },
    })
    const data = await Promise.all(entries.map(async ({ obligation, ...entry }) => ({
      ...entry, current: !entry.revocation && (!obligation || await currentObligation(prisma, obligation)),
      quoteId: obligation?.quoteId, quoteVersionId: obligation?.quoteVersionId,
    })))
    return { data }
  })

  app.post<{ Params: UnitParams }>(base, async (req, reply) => {
    const parsed = authorizationSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Completá el canal, la fecha y el respaldo escrito de la autorización')
    const data = parsed.data
    const actor = intakeActor(req)
    const result = await runOperation(req, async db => {
      const { id: orderId, wodId } = req.params
      await receptionReady(db, orderId, wodId, actor)
      const acceptedAt = new Date(data.acceptedAt)
      if (acceptedAt > new Date()) throw new AppError(422, 'La fecha de aceptación está en el futuro')

      let obligationId: string | undefined
      let purchaseServiceId: string | undefined
      let quoteId: string | undefined
      let scope: Prisma.InputJsonObject
      if (data.kind === 'DIAGNOSIS') {
        scope = { description: data.description, feeCRC: new Prisma.Decimal(data.feeCRC).toFixed(2) }
      } else {
        const obligation = await db.quoteVersionUnit.findFirst({
          where: { quoteVersionId: data.quoteVersionId, workOrderDeviceId: wodId, workOrderId: orderId },
          include: { ...obligationFields.include, services: { orderBy: { position: 'asc' } } },
        })
        if (!obligation || !await currentObligation(db, obligation)) {
          throw new AppError(422, 'Seleccioná la versión vigente emitida para este equipo')
        }
        const { issuedAt, acceptThrough } = obligation.version
        if (!issuedAt || !acceptThrough || acceptedAt < issuedAt || acceptedAt > acceptThrough) {
          throw new AppError(422, 'La aceptación debe corresponder al período de vigencia de esta versión')
        }
        obligationId = obligation.id
        quoteId = obligation.quoteId
        const service = data.kind === 'PURCHASE' ? obligation.services.find(item => item.id === data.purchaseServiceId && item.itemType === 'part') : undefined
        if (data.kind === 'PURCHASE' && !service) throw new AppError(422, 'Seleccioná un repuesto de este equipo en la versión emitida')
        purchaseServiceId = service?.id
        scope = {
          quoteVersionId: obligation.quoteVersionId,
          totalCRC: (service?.subtotal ?? obligation.totalCRC).toFixed(2),
          lines: (service ? [service] : obligation.services).map(item => ({
            id: item.id, description: item.description, quantity: item.quantity.toFixed(2), subtotal: item.subtotal.toFixed(2),
          })),
        }
      }

      const prior = await db.workAuthorization.findFirst({ where: {
        workOrderDeviceId: wodId, kind: data.kind, quoteVersionUnitId: obligationId ?? null,
        purchaseServiceId: purchaseServiceId ?? null, revocation: null,
      }, select: { id: true } })
      if (prior) throw new AppError(409, 'Ya existe una autorización vigente para este alcance')
      const { kind, channel, acceptedByRef, evidenceReference, writtenText } = data
      const authorization = await db.workAuthorization.create({
        data: { workOrderDeviceId: wodId, kind, channel, acceptedByRef, evidenceReference, writtenText,
          evidenceDigest: digest(writtenText), acceptedAt, recordedById: actor,
          quoteVersionUnitId: obligationId, purchaseServiceId, scopeSnapshot: scope },
        select: { id: true },
      })
      if (quoteId && kind === 'INTERVENTION') {
        const acceptance = await completeQuoteAcceptance(db, quoteId)
        if (acceptance) await db.quote.update({
          where: { id: quoteId }, data: { status: 'APPROVED', approvedAt: acceptance.acceptedAt, approvedBy: acceptance.acceptedByRef },
        })
      }
      return authorization
    })
    return reply.code(201).send(result)
  })

  app.post<{ Params: EntryParams }>(`${base}/:authorizationId/revoke`, async req => {
    const body = reasonSchema.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Registrá el motivo de la revocación')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      const record = await db.workAuthorization.findFirst({
        where: { id: req.params.authorizationId, workOrderDeviceId: req.params.wodId,
          unit: { workOrderId: req.params.id, intakes: { some: { recordedById: actor } } } },
        include: { obligation: obligationFields, revocation: true },
      })
      if (!record) throw new AppError(404, 'Autorización no disponible')
      if (record.revocation) throw new AppError(409, 'La autorización ya fue revocada')
      await db.authorizationRevocation.create({ data: {
        authorizationId: record.id, recordedById: actor, reason: body.data.reason,
      } })
      const ready = await db.workOrderDevice.findFirst({
        where: { id: req.params.wodId, repairScope: { authorizationId: record.id }, status: 'READY_FOR_DELIVERY' }, select: { id: true },
      })
      if (ready) await db.workOrderDevice.update({
        where: { id: ready.id }, data: { status: 'QUALITY_CHECK',
          history: { create: { fromStatus: 'READY_FOR_DELIVERY', toStatus: 'QUALITY_CHECK', notes: 'Autorización revocada' } } },
      })
      if (record.kind === 'INTERVENTION' && record.obligation?.quote.status === 'APPROVED' && await currentObligation(db, record.obligation)) {
        await db.quote.update({
          where: { id: record.obligation.quoteId }, data: { status: 'SENT', approvedAt: null, approvedBy: null },
        })
      }
      return { id: record.id }
    })
  })
}
