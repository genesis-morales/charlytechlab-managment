import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { Prisma, type QuoteVersionService } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { operationIdentity, replayOperation, runOperation } from '../../lib/operation'
import { imageMime } from '../../lib/product-images'
import { liveAllocation } from '../quotes/reconciliation.route'
import { issueHandoverCertificate, type CustodySnapshot } from '../warranties/handover-certificate'
import { serviceCoverage } from '../warranties/service-policy'
import { requireAuthorization } from './authorization.route'
import { digest, intakeActor, intakePhotoMaxBytes, intakeUnit, readIntakePhoto, storeIntakePhoto } from './intake'
import { requireQuality } from './quality.route'

const ref = z.string().trim().min(1).max(180)
const paragraph = z.string().trim().min(3).max(2000)
const time = z.iso.datetime({ offset: true })
const canReturn = ['RECEIVED', 'DIAGNOSING', 'QUOTED', 'AWAITING_APPROVAL', 'APPROVED', 'WAITING_PARTS',
  'REPAIRING', 'QUALITY_CHECK', 'READY_FOR_DELIVERY', 'CANCELLED', 'REJECTED_BY_CUSTOMER']
const schema = z.object({
  kind: z.enum(['REPAIRED', 'RETURNED']), authorizationId: ref.optional(), handedOverAt: time.optional(),
  recipient: ref, condition: paragraph, accessories: z.array(ref).max(30), returnReason: paragraph.optional(),
  evidence: z.object({ channel: z.enum(['SIGNED', 'WHATSAPP', 'EMAIL']), reference: ref, text: paragraph, photoId: ref.optional() }).strict(),
  performed: z.array(z.object({ serviceId: ref, performedAt: time, summary: paragraph }).strict()).max(100)
    .refine(items => new Set(items.map(item => item.serviceId)).size === items.length),
}).strict().refine(value => (value.kind === 'RETURNED') === Boolean(value.returnReason))
type Input = z.infer<typeof schema>
type Params = { id: string; wodId: string }
const route = '/:id/devices/:wodId/handover'
const dateFormat = new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Costa_Rica' })
const html = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

function returnDocument(custody: CustodySnapshot, input: Input, at: Date, services: QuoteVersionService[], pending: boolean) {
  const performed = services.map(item => `<li>${html(item.description)}</li>`).join('')
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Constancia de devolución</title><style>body{font:16px system-ui;color:#21152c;margin:2rem auto;max-width:44rem;padding:0 1rem}p,li{overflow-wrap:anywhere}</style><h1>Constancia de devolución</h1><p>Charly Tech Lab · ${html(custody.orderNumber)} · ${dateFormat.format(at)} (Costa Rica)</p><p>${html(custody.title)}${custody.serialNumber ? ' · ' + html(custody.serialNumber) : ''}</p><p>Cliente ${html(custody.customerName)} · Receptor ${html(input.recipient)}</p><h2>Condición de salida</h2><p>${html(input.condition)}</p><p>${html(input.returnReason ?? '')}</p><h2>Accesorios devueltos</h2>${custody.accessories.length ? '<ul>' + custody.accessories.map(item => '<li>' + html(item) + '</li>').join('') + '</ul>' : '<p>Sin accesorios registrados en la devolución.</p>'}${performed ? '<h2>Servicios registrados</h2><ul>' + performed + '</ul>' : ''}${pending ? '<p>La cobertura del trabajo registrado queda en revisión.</p>' : ''}<p>Esta constancia registra la salida física del equipo. El expediente financiero conserva el saldo y la conciliación aplicables.</p></html>`
}

async function closeHandover(db: Prisma.TransactionClient, params: Params, actor: string, input: Input, directory: string) {
  await intakeUnit(db, params.id, params.wodId, actor)
  const unit = await db.workOrderDevice.findUniqueOrThrow({ where: { id: params.wodId }, include: {
    device: { select: { customerId: true, ownerType: true, deviceType: true, brand: true, model: true, serialNumber: true } },
    workOrder: { select: { number: true, customer: { select: { id: true, name: true } } } },
    repairScope: true, handover: { select: { id: true } },
    intakes: { orderBy: { observedAt: 'asc' }, take: 1, select: { observedAt: true } },
  } })
  if (unit.handover) throw new AppError(409, 'El equipo ya tiene un cierre de custodia')
  if (unit.device.ownerType !== 'CUSTOMER' || unit.device.customerId !== unit.workOrder.customer.id) {
    throw new AppError(422, 'La ficha y el cliente de esta custodia deben corresponder')
  }
  const repaired = input.kind === 'REPAIRED'
  if ((repaired && unit.status !== 'READY_FOR_DELIVERY') || (!repaired && !canReturn.includes(unit.status))) {
    throw new AppError(422, 'El estado del equipo no permite registrar este tipo de cierre')
  }
  const now = new Date()
  const at = input.handedOverAt ? new Date(input.handedOverAt) : now
  if (!unit.intakes[0] || at < unit.intakes[0].observedAt || at > now) {
    throw new AppError(422, 'Registrá una fecha real posterior a la recepción y que ya haya ocurrido')
  }
  const actorScope = unit.repairScope?.authorizationId
  if (actorScope && input.authorizationId && actorScope !== input.authorizationId) {
    throw new AppError(422, 'La autorización seleccionada no corresponde a la reparación ejecutada')
  }
  const scopeId = actorScope ?? input.authorizationId
  const scope = scopeId ? await db.workAuthorization.findFirst({ where: {
    id: scopeId, workOrderDeviceId: unit.id, kind: 'INTERVENTION',
  }, include: { obligation: { include: { services: true } }, revocation: true } }) : null
  if ((scopeId && !scope?.obligation) || ((repaired || input.performed.length) && !actorScope)) {
    throw new AppError(422, 'El trabajo realizado debe corresponder al alcance de intervención de este equipo')
  }
  const obligation = scope?.obligation
  const services = obligation?.services.filter(item => ['service', 'labor'].includes(item.itemType)) ?? []
  const repairStart = input.performed.length ? await db.workOrderStatusHistory.findFirst({
    where: { workOrderDeviceId: unit.id, toStatus: 'REPAIRING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true },
  }) : null
  const performed = input.performed.map(item => {
    const line = services.find(service => service.id === item.serviceId)
    const performedAt = new Date(item.performedAt)
    if (!line || !scope || !repairStart || performedAt < repairStart.createdAt || performedAt < scope.acceptedAt || performedAt > at) {
      throw new AppError(422, 'El servicio y la fecha ejecutada deben corresponder al alcance autorizado de este equipo')
    }
    return { line, performedAt, workSummary: item.summary }
  })
  if (repaired && (!services.length || performed.length !== services.length)) {
    throw new AppError(422, 'Registrá todos los servicios ejecutados o seleccioná devolución para un alcance parcial')
  }
  const photo = input.evidence.photoId ? await db.privateEvidence.findFirst({ where: {
    id: input.evidence.photoId, workOrderDeviceId: unit.id, uploadedById: actor, purpose: 'HANDOVER', state: 'AVAILABLE',
  } }) : null
  if (input.evidence.photoId && !photo) throw new AppError(422, 'La fotografía de cierre debe pertenecer a este equipo')
  if (photo) await readIntakePhoto(directory, photo.storageKey, photo.contentDigest)

  let qualityId: string | null = null
  let coverages: { line: QuoteVersionService; dates: ReturnType<typeof serviceCoverage> }[] = []
  let coverageReviewRequired = false
  if (scope && performed.length) {
    try {
      await requireAuthorization(db, params.id, unit.id, actor, 'INTERVENTION', scope.id)
      const performedLines = performed.map(({ line }) => line)
      if (performedLines.some(line => !line.qualityServiceCode && !line.finalTemplateId)) throw new AppError(422, 'Falta identificar el checklist de algún servicio realizado')
      const qa = await requireQuality(db, unit.id, scope.id, 'FINAL', repaired ? undefined : performedLines)
      if (qa.finalizedAt > at || performed.some(item => item.performedAt > qa.finalizedAt)) {
        throw new AppError(422, 'La fecha de salida y los trabajos deben corresponder al control final')
      }
      coverages = performed.map(({ line }) => {
        if (!line.warrantyPolicy) throw new AppError(422, 'Falta asignar la política de garantía de un servicio realizado')
        return { line, dates: serviceCoverage(line.warrantyPolicy, at) }
      })
      qualityId = qa.id
    } catch (error) {
      if (repaired || !(error instanceof AppError) || ![404, 422].includes(error.statusCode)) throw error
      coverageReviewRequired = true
    }
  }

  const allocations = obligation ? await db.paymentAllocation.findMany({ where: {
    quoteVersionUnitId: obligation.id, appliedAt: { lte: at }, ...liveAllocation,
  }, select: { id: true, amountCRC: true } }) : []
  const paid = allocations.reduce((sum, item) => sum.add(item.amountCRC), new Prisma.Decimal(0))
  if (repaired && (!obligation || !qualityId || !obligation.totalCRC.eq(paid))) {
    throw new AppError(422, 'Acreditá y aplicá el saldo exigible completo de la unidad y versión que se entrega')
  }
  const custody: CustodySnapshot = {
    orderNumber: unit.workOrder.number, customerId: unit.workOrder.customer.id, customerName: unit.workOrder.customer.name,
    title: [unit.device.brand, unit.device.model].filter(Boolean).join(' ') || unit.device.deviceType,
    deviceType: unit.device.deviceType, serialNumber: unit.device.serialNumber, condition: input.condition, accessories: input.accessories,
  }
  const documentHtml = coverages.length ? null : returnDocument(custody, input, at, performed.map(row => row.line), coverageReviewRequired)
  const closing = await db.unitHandover.create({ data: {
    workOrderDeviceId: unit.id, kind: input.kind, quoteVersionUnitId: obligation?.id, authorizationId: scope?.id, qualityRunId: qualityId,
    evidenceId: photo?.id, evidenceChannel: input.evidence.channel, evidenceReference: input.evidence.reference,
    evidenceText: input.evidence.text, evidenceDigest: digest(input.evidence.text), handedOverAt: at, recordedById: actor,
    recipientRef: input.recipient, custodySnapshot: custody, returnReason: input.returnReason, coverageReviewRequired,
    obligationTotalAtCloseCRC: obligation?.totalCRC, verifiedPaidAtCloseCRC: obligation ? paid : null,
    documentHtml, documentDigest: documentHtml ? digest(documentHtml) : null,
  }, select: { id: true } })
  if (obligation && performed.length) await db.handoverPerformedService.createMany({ data: performed.map(item => ({
    handoverId: closing.id, quoteVersionUnitId: obligation.id, quoteVersionServiceId: item.line.id,
    workSummary: item.workSummary, performedAt: item.performedAt,
  })) })
  if (repaired && obligation && allocations.length) await db.handoverAllocation.createMany({ data: allocations.map(entry => ({
    handoverId: closing.id, quoteVersionUnitId: obligation.id, allocationId: entry.id,
  })) })
  if (obligation && coverages.length) {
    const expiresAt = new Date(Math.max(...coverages.map(row => row.dates.expiresAt.getTime())))
    const warranty = await db.warranty.create({ data: { handoverId: closing.id, workOrderDeviceId: unit.id,
      customerId: custody.customerId, startsAt: at, expiresAt }, select: { id: true } })
    await db.warrantyCoverage.createMany({ data: coverages.map(({ line, dates }) => ({
      warrantyId: warranty.id, handoverId: closing.id, quoteVersionUnitId: obligation.id,
      quoteVersionServiceId: line.id, ...dates,
    })) })
  }
  await db.unitHandover.update({ where: { id: closing.id }, data: { sealedAt: now } })
  const certificate = coverages.length ? await issueHandoverCertificate(db, closing.id, actor) : null
  const status = repaired ? 'DELIVERED' : 'CLOSED'
  await db.workOrderDevice.update({ where: { id: unit.id }, data: { status, history: {
    create: { fromStatus: unit.status, toStatus: status, notes: repaired ? 'Entrega reparada registrada' : 'Devolución registrada' },
  } } })
  return { id: closing.id, certificateId: certificate?.id ?? null }
}

export async function handoverRoutes(app: FastifyInstance, options: { directory: string }) {
  await app.register(multipart, { limits: { fileSize: intakePhotoMaxBytes, fields: 0, files: 1, parts: 1 }, throwFileSizeLimit: true })
  async function getClosed(params: Params, actor: string) {
    await intakeUnit(prisma, params.id, params.wodId, actor)
    return prisma.unitHandover.findFirst({ where: { workOrderDeviceId: params.wodId, sealedAt: { not: null } } })
  }
  app.get<{ Params: Params }>(route, async req => {
    const closing = await getClosed(req.params, intakeActor(req))
    if (closing) {
      const certificates = await prisma.warrantyCertificate.findMany({ where: { warranty: { handoverId: closing.id } },
        orderBy: { version: 'desc' }, select: { id: true, number: true, revokedAt: true } })
      return { closed: { id: closing.id, kind: closing.kind, handedOverAt: closing.handedOverAt,
        coverageReviewRequired: closing.coverageReviewRequired, hasDocument: Boolean(closing.documentDigest),
        evidenceReference: closing.evidenceReference, evidenceText: closing.evidenceText, evidenceChannel: closing.evidenceChannel,
        photoId: closing.evidenceId, totalAtClose: closing.obligationTotalAtCloseCRC, paidAtClose: closing.verifiedPaidAtCloseCRC,
        certificates } }
    }
    const unit = await prisma.workOrderDevice.findUniqueOrThrow({ where: { id: req.params.wodId }, select: {
      status: true, repairScope: { select: { authorization: { select: { id: true, obligation: { select: { services: {
        where: { itemType: { in: ['service', 'labor'] } },
        orderBy: { position: 'asc' }, select: { id: true, description: true, warrantyPolicy: true },
      } } } } } } },
    } })
    return { closed: null, status: unit.status, authorizationId: unit.repairScope?.authorization.id ?? null,
      services: unit.repairScope?.authorization.obligation?.services ?? [] }
  })
  app.post<{ Params: Params }>(route, async (req, reply) => {
    const input = schema.safeParse(req.body)
    if (!input.success) throw new AppError(400, 'Revisá el tipo de cierre, receptor, condición, trabajos y respaldo de salida')
    const actor = intakeActor(req)
    const result = await runOperation(req, db => closeHandover(db, req.params, actor, input.data, options.directory))
    return reply.code(201).send(result)
  })
  app.get<{ Params: Params }>(`${route}/document`, async (req, reply) => {
    const closing = await getClosed(req.params, intakeActor(req))
    if (!closing?.documentHtml || closing.documentDigest !== digest(closing.documentHtml)) {
      throw new AppError(404, 'Consultá el certificado de este cierre cuando corresponda')
    }
    return reply.type('text/html; charset=utf-8')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      .header('Content-Disposition', 'attachment; filename="devolucion.html"').send(closing.documentHtml)
  })
  app.post<{ Params: Params }>(`${route}/photo`, async (req, reply) => {
    const actor = intakeActor(req)
    const unit = await intakeUnit(prisma, req.params.id, req.params.wodId, actor)
    if (!req.isMultipart()) throw new AppError(400, 'Adjuntá una fotografía del cierre')
    const part = await req.file()
    if (!part || part.fieldname !== 'file') throw new AppError(400, 'Adjuntá una fotografía del cierre')
    const bytes = await part.toBuffer()
    const mediaType = imageMime(bytes)
    if (!mediaType || mediaType !== part.mimetype) throw new AppError(400, 'Usá una fotografía JPG, PNG o WebP válida')
    const contentDigest = digest(bytes)
    req.body = { contentDigest, mediaType, length: bytes.length }
    const replay = await replayOperation(req)
    if (replay.found) return reply.code(201).send(replay.response)
    if (!canReturn.includes(unit.status)) throw new AppError(422, 'El equipo ya no está en custodia')
    const storageKey = digest(JSON.stringify([actor, unit.id, 'handover', operationIdentity(req).key, contentDigest]))
    await storeIntakePhoto(options.directory, storageKey, bytes)
    const result = await runOperation(req, async db => {
      const current = await intakeUnit(db, req.params.id, req.params.wodId, actor)
      if (!canReturn.includes(current.status)) throw new AppError(422, 'El equipo ya no está en custodia')
      return db.privateEvidence.create({ data: { workOrderDeviceId: unit.id, purpose: 'HANDOVER', state: 'AVAILABLE',
        availableAt: new Date(), byteLength: bytes.length, contentDigest, mediaType, storageKey, uploadedById: actor }, select: { id: true } })
    })
    return reply.code(201).send(result)
  })
  app.get<{ Params: Params }>(`${route}/photo`, async (req, reply) => {
    const closing = await getClosed(req.params, intakeActor(req))
    const photo = closing?.evidenceId ? await prisma.privateEvidence.findFirst({
      where: { id: closing.evidenceId, workOrderDeviceId: req.params.wodId, purpose: 'HANDOVER', state: 'AVAILABLE' },
    }) : null
    if (!photo) throw new AppError(404, 'Fotografía de cierre no disponible')
    return reply.type(photo.mediaType).header('Content-Security-Policy', "default-src 'none'")
      .send(await readIntakePhoto(options.directory, photo.storageKey, photo.contentDigest))
  })
}
