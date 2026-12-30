import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { imageMime } from '../../lib/product-images'
import { operationIdentity, replayOperation, runOperation } from '../../lib/operation'
import {
  digest, intakeActor, intakeFields, intakePhotoLimit, intakePhotoMaxBytes, intakePhotoView,
  intakeUnit, newIntakeRevision, readIntakePhoto, storeIntakePhoto, type IntakeFields,
} from './intake'

type UnitParams = { id: string; wodId: string }
type IntakeParams = UnitParams & { intakeId: string }
const base = '/:id/devices/:wodId/intakes'
const edit = intakeFields.extend({ expectedUpdatedAt: z.iso.datetime() }).strict()
const copyVersion = 'intake-es-1'

async function requireOpenCustody(db: Prisma.TransactionClient, params: UnitParams, actor: string) {
  const unit = await intakeUnit(db, params.id, params.wodId, actor)
  if (unit.status === 'DELIVERED' || unit.status === 'CLOSED') throw new AppError(409, 'El expediente de recepción se conserva como historial del ingreso')
}
const views = ['TOP', 'BASE', 'DISPLAY', 'KEYBOARD', 'LEFT_SIDE', 'RIGHT_SIDE', 'SERIAL', 'DAMAGE'] as const
const states = { FUNCTIONAL: 'Funcional', DEFECTIVE: 'Defectuoso', NOT_CHECKED: 'No verificado', NOT_APPLICABLE: 'No aplica' }
const formatDate = new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Costa_Rica' })
const htmlEscape = (value: string) => value.replace(/[&<>"']/g, symbol => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[symbol]!)

async function accessibleIntake(db: Prisma.TransactionClient, params: IntakeParams, actor: string) {
  const record = await db.intakeRecord.findFirst({
    where: {
      id: params.intakeId, workOrderDeviceId: params.wodId, recordedById: actor,
      unit: { workOrderId: params.id, workflowVersion: 1 },
    },
  })
  if (!record) throw new AppError(404, 'Recepción no disponible')
  return record
}

function requireDraft(record: { finalizedAt: Date | null }) {
  if (record.finalizedAt) throw new AppError(409, 'La recepción está cerrada. Creá una revisión para corregirla')
}

function requireCurrentDraft(record: { finalizedAt: Date | null; updatedAt: Date }, expectedUpdatedAt: string) {
  requireDraft(record)
  if (new Date(expectedUpdatedAt).getTime() !== record.updatedAt.getTime()) {
    throw new AppError(409, 'La recepción cambió. Volvé a cargarla antes de guardar')
  }
}

function makeCopy(
  number: string, record: Prisma.IntakeRecordGetPayload<{}>,
  data: IntakeFields, finalizedAt: Date,
) {
  const customer = record.customerSnapshot as { name: string; phone?: string | null }
  const device = record.equipmentSnapshot as { deviceType: string; brand?: string | null; model?: string | null; serialNumber?: string | null }
  const equipment = [device.deviceType, device.brand, device.model, device.serialNumber].filter(Boolean).join(' · ')
  const contact = [customer.name, customer.phone].filter(Boolean).join(' · ')
  const checklist = data.observations.functions.map(item => `<li>${htmlEscape(item.name)} · ${states[item.state]}</li>`).join('')
  const accessories = data.accessories.map(item =>
    `<li>${item.quantity} × ${htmlEscape(item.name)} · ${htmlEscape(item.condition)}</li>`,
  ).join('') || '<li>Ninguno registrado</li>'
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Recepción ${htmlEscape(number)}</title><style>body{font:16px system-ui;max-width:720px;margin:2rem auto;padding:0 1rem;color:#20152e}h1,h2{color:#482575}p,li{overflow-wrap:anywhere}</style><h1>Recepción del equipo</h1><p>Charly Tech Lab · ${htmlEscape(number)} · Revisión ${record.revision}</p><p>Ingreso ${formatDate.format(record.observedAt)} · Copia ${formatDate.format(finalizedAt)} (Costa Rica)</p><h2>Cliente y equipo</h2><p>${htmlEscape(contact)}</p><p>${htmlEscape(equipment)}</p><h2>Estado inicial</h2><p>${htmlEscape(data.problemReported)}</p><p>${htmlEscape(data.observations.physicalCondition)}</p><ul>${checklist}</ul><h2>Accesorios</h2><ul>${accessories}</ul></html>`
}

export async function intakeRoutes(app: FastifyInstance, options: { directory: string }) {
  await app.register(multipart, {
    limits: { fileSize: intakePhotoMaxBytes, files: 1, fields: 0, parts: 1 }, throwFileSizeLimit: true,
  })

  app.get<{ Params: UnitParams }>(base, async req => {
    const actor = intakeActor(req)
    await intakeUnit(prisma, req.params.id, req.params.wodId, actor)
    const records = await prisma.intakeRecord.findMany({
      where: { workOrderDeviceId: req.params.wodId, recordedById: actor },
      orderBy: [{ observedAt: 'desc' }, { revision: 'desc' }],
      select: {
        id: true, stage: true, revision: true, observedAt: true, updatedAt: true, finalizedAt: true, correctionReason: true,
        problemReported: true, observations: true, accessories: true, copyDigest: true,
        evidence: { orderBy: { evidenceId: 'asc' }, select: {
          evidenceId: true, view: true, evidence: { select: { state: true } },
        } },
      },
    })
    return { data: records }
  })

  app.post<{ Params: UnitParams }>(base, async (req, reply) => {
    const body = newIntakeRevision.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Revisá los datos de la recepción')
    const actor = intakeActor(req)
    const result = await runOperation(req, async db => {
      await requireOpenCustody(db, req.params, actor)
      const previous = await db.intakeRecord.findMany({
        where: { workOrderDeviceId: req.params.wodId, recordedById: actor }, orderBy: { revision: 'desc' },
        select: { stage: true, revision: true, finalizedAt: true, customerSnapshot: true, equipmentSnapshot: true },
      })
      const { stage, correctionReason, ...fields } = body.data
      const prior = previous.find(record => record.stage === stage)
      if (previous.some(record => !record.finalizedAt)) throw new AppError(409, 'Completá primero la recepción abierta')
      if (stage === 'PICKUP' && previous.some(record => record.stage === 'WORKSHOP')) {
        throw new AppError(422, 'El registro de recogida precede a la recepción en taller')
      }
      if (prior && !correctionReason) throw new AppError(422, 'Indicá el motivo de esta revisión')
      const source = prior ?? previous[0]
      return db.intakeRecord.create({
        data: {
          workOrderDeviceId: req.params.wodId, recordedById: actor, observedAt: new Date(),
          stage, revision: (prior?.revision ?? 0) + 1, correctionReason, ...fields,
          customerSnapshot: source.customerSnapshot as Prisma.InputJsonObject,
          equipmentSnapshot: source.equipmentSnapshot as Prisma.InputJsonObject,
        },
        select: { id: true },
      })
    })
    return reply.code(201).send(result)
  })

  app.patch<{ Params: IntakeParams }>(`${base}/:intakeId`, async req => {
    const body = edit.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Revisá los datos de la recepción')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      await requireOpenCustody(db, req.params, actor)
      const record = await accessibleIntake(db, req.params, actor)
      const { expectedUpdatedAt, ...data } = body.data
      requireCurrentDraft(record, expectedUpdatedAt)
      const updatedAt = new Date(Math.max(Date.now(), record.updatedAt.getTime() + 1))
      return db.intakeRecord.update({ where: { id: record.id }, data: { ...data, updatedAt }, select: { id: true } })
    })
  })

  app.post<{ Params: IntakeParams }>(`${base}/:intakeId/evidence`, {
    config: { rateLimit: { max: 50, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const actor = intakeActor(req)
    const record = await accessibleIntake(prisma, req.params, actor)
    const view = intakePhotoView.safeParse((req.query as {view?: string}).view)
    if (!view.success || !req.isMultipart()) throw new AppError(400, 'Seleccioná una vista y una fotografía válida')
    const part = await req.file()
    if (!part || part.fieldname !== 'file') throw new AppError(400, 'La solicitud debe contener una sola fotografía')
    const buffer = await part.toBuffer()
    const mediaType = imageMime(buffer)
    if (!mediaType || mediaType !== part.mimetype) throw new AppError(400, 'Usá una fotografía JPG, PNG o WebP válida')
    const contentDigest = digest(buffer)
    req.body = { digest: contentDigest, mediaType, byteLength: buffer.length, view: view.data }
    const previous = await replayOperation(req)
    if (previous.found) return reply.code(201).send(previous.response)
    await requireOpenCustody(prisma, req.params, actor)
    requireDraft(record)
    if (await prisma.intakeEvidence.count({ where: { intakeId: record.id } }) >= intakePhotoLimit) {
      throw new AppError(422, 'La recepción alcanzó el límite de fotografías')
    }
    const identity = operationIdentity(req)
    const storageKey = digest(JSON.stringify([actor, record.id, identity.key, contentDigest, view.data]))
    await storeIntakePhoto(options.directory, storageKey, buffer)

    const result = await runOperation(req, async db => {
      await requireOpenCustody(db, req.params, actor)
      const fresh = await accessibleIntake(db, req.params, actor)
      requireDraft(fresh)
      if (await db.intakeEvidence.count({ where: { intakeId: fresh.id } }) >= intakePhotoLimit) {
        throw new AppError(422, 'La recepción alcanzó el límite de fotografías')
      }
      const evidence = await db.privateEvidence.create({
        data: {
          workOrderDeviceId: fresh.workOrderDeviceId, uploadedById: actor, purpose: 'INTAKE', storageKey,
          mediaType, contentDigest, byteLength: buffer.length, state: 'AVAILABLE', availableAt: new Date(),
        },
        select: { id: true },
      })
      await db.intakeEvidence.create({
        data: { intakeId: fresh.id, evidenceId: evidence.id, workOrderDeviceId: fresh.workOrderDeviceId, view: view.data },
      })
      return evidence
    })
    return reply.code(201).send(result)
  })

  app.get<{ Params: IntakeParams & { evidenceId: string } }>(`${base}/:intakeId/evidence/:evidenceId/content`, async (req, reply) => {
    const record = await accessibleIntake(prisma, req.params, intakeActor(req))
    const result = await prisma.intakeEvidence.findFirst({
      where: { intakeId: record.id, evidenceId: req.params.evidenceId, evidence: { purpose: 'INTAKE', state: 'AVAILABLE' } },
      select: { evidence: { select: { storageKey: true, mediaType: true, contentDigest: true } } },
    })
    if (!result) throw new AppError(404, 'Evidencia no disponible')
    const { storageKey, contentDigest, mediaType } = result.evidence
    const bytes = await readIntakePhoto(options.directory, storageKey, contentDigest)
    return reply.type(mediaType).header('Content-Security-Policy', "default-src 'none'").send(bytes)
  })

  app.post<{ Params: IntakeParams }>(`${base}/:intakeId/finalize`, async req => {
    const body = edit.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Revisá los datos de la recepción')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      await requireOpenCustody(db, req.params, actor)
      const record = await accessibleIntake(db, req.params, actor)
      const { expectedUpdatedAt, ...data } = body.data
      requireCurrentDraft(record, expectedUpdatedAt)
      const finalizedAt = new Date(Math.max(Date.now(), record.updatedAt.getTime() + 1))
      if (record.stage === 'PICKUP') {
        return db.intakeRecord.update({ where: { id: record.id }, data: { ...data, finalizedAt, updatedAt: finalizedAt }, select: { id: true } })
      }
      const photos = await db.intakeEvidence.findMany({
        where: { intakeId: record.id, evidence: { state: 'AVAILABLE', purpose: 'INTAKE' } },
        select: { view: true, evidence: { select: { storageKey: true, contentDigest: true } } },
      })
      const captured = new Set(photos.map(photo => photo.view))
      const accounted = new Set([...captured, ...data.observations.photoOmissions.map(item => item.view)])
      if (!views.some(view => captured.has(view)) || views.some(view => !accounted.has(view))) {
        throw new AppError(422, 'Adjuntá evidencia y justificá las vistas de recepción que no aplican')
      }
      for (const { evidence } of photos) {
        try { await readIntakePhoto(options.directory, evidence.storageKey, evidence.contentDigest) }
        catch (error) {
          if (!(error instanceof AppError) || error.statusCode !== 404) throw error
          throw new AppError(422, 'Hay evidencia que no se pudo verificar. La recepción sigue abierta')
        }
      }
      const unit = await intakeUnit(db, req.params.id, req.params.wodId, actor)
      const copyHtml = makeCopy(unit.workOrder.number, record, data, finalizedAt)
      return db.intakeRecord.update({
        where: { id: record.id },
        data: { ...data, finalizedAt, updatedAt: finalizedAt, copyHtml, copyDigest: digest(copyHtml), copyTemplateVersion: copyVersion },
        select: { id: true },
      })
    })
  })

  app.get<{ Params: IntakeParams }>(`${base}/:intakeId/copy`, async (req, reply) => {
    const record = await accessibleIntake(prisma, req.params, intakeActor(req))
    if (!record.finalizedAt || !record.copyHtml || record.copyDigest !== digest(record.copyHtml)) {
      throw new AppError(404, 'La copia de recepción todavía no está disponible')
    }
    return reply.type('text/html; charset=utf-8')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      .header('Content-Disposition', 'attachment; filename="recepcion.html"').send(record.copyHtml)
  })
}
