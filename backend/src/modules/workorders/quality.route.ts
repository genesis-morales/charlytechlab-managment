import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { Prisma, type QualityStage } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { operationIdentity, replayOperation, runOperation } from '../../lib/operation'
import { imageMime } from '../../lib/product-images'
import { requireAuthorization } from './authorization.route'
import { digest, intakeActor, intakePhotoMaxBytes, intakeUnit, readIntakePhoto, storeIntakePhoto } from './intake'

const ref = z.string().min(1).max(128)
const note = z.string().trim().min(1).max(1500)
const code = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
const stage = z.enum(['INITIAL', 'FINAL'])
const criteria = z.object({
  instruction: note, measurementRequired: z.boolean(), evidenceRequired: z.boolean(), allowNotApplicable: z.boolean(),
}).strict()
const templateSchema = z.object({
  serviceCode: code, deviceType: z.string().trim().toLowerCase().min(1).max(100), stage,
  approvalReference: note,
  items: z.array(z.object({ code, label: note, required: z.boolean(), criteria }).strict()).min(1).max(40)
    .refine(items => new Set(items.map(item => item.code)).size === items.length && items.some(item => item.required)),
}).strict()
const openSchema = z.object({ stage, authorizationId: ref }).strict()
const expected = z.object({ expectedUpdatedAt: z.iso.datetime() }).strict()
const resultSchema = expected.extend({
  outcome: z.enum(['PENDING', 'PASSED', 'FAILED', 'NOT_APPLICABLE']),
  measurement: z.object({ value: z.number().finite(), unit: z.string().trim().min(1).max(50) }).strict().optional(),
  notes: note.optional(),
  notApplicableReason: note.optional(),
}).strict()

type Unit = { id: string; wodId: string }
type Run = Unit & { runId: string }
type Check = Run & { checkId: string }
const base = '/:id/devices/:wodId/quality-runs'
const runPath = `${base}/:runId`
const checkPath = `${runPath}/checks/:checkId`
const stamp = (current: Date) => new Date(Math.max(Date.now(), current.getTime() + 1))

export async function qualityTemplateRoutes(app: FastifyInstance) {
  app.get('/templates', async () => ({
    data: await prisma.qualityTemplateVersion.findMany({
      where: { publishedAt: { not: null } }, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 100,
      include: { items: { orderBy: { code: 'asc' } } },
    }),
  }))
  app.post('/templates', async (req, reply) => {
    const body = templateSchema.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Revisá los criterios, las pruebas obligatorias y la referencia de aprobación')
    const result = await runOperation(req, async db => {
      const { items, approvalReference, ...key } = body.data
      const last = await db.qualityTemplateVersion.findFirst({ where: key, orderBy: { version: 'desc' }, select: { version: true } })
      const record = await db.qualityTemplateVersion.create({
        data: { ...key, approvalReference, publishedById: intakeActor(req), version: (last?.version ?? 0) + 1,
          items: { create: items } }, select: { id: true, version: true },
      })
      await db.qualityTemplateVersion.update({ where: { id: record.id }, data: { publishedAt: new Date() } })
      return record
    })
    return reply.code(201).send(result)
  })
}

async function accessRun(db: Prisma.TransactionClient, params: Run, actor: string) {
  await intakeUnit(db, params.id, params.wodId, actor)
  const run = await db.qualityRun.findFirst({ where: { id: params.runId, workOrderDeviceId: params.wodId } })
  if (!run) throw new AppError(404, 'Ejecución de calidad no disponible')
  return run
}

async function editableRun(db: Prisma.TransactionClient, params: Run, actor: string, updatedAt?: string) {
  const run = await accessRun(db, params, actor)
  if (run.finalizedAt) throw new AppError(409, 'La ejecución se cerró. Abrí una nueva para volver a probar')
  if (updatedAt && new Date(updatedAt).getTime() !== run.updatedAt.getTime()) throw new AppError(409, 'Los resultados cambiaron. Volvé a cargar la ejecución')
  await requireAuthorization(db, params.id, params.wodId, actor, 'INTERVENTION', run.authorizationId)
  return run
}

function validOutcome(item: { outcome: string; notApplicableReason: string | null; measurement: Prisma.JsonValue; criteriaSnapshot: Prisma.JsonValue }) {
  const rule = criteria.parse(item.criteriaSnapshot)
  if (item.outcome === 'NOT_APPLICABLE' && (!rule.allowNotApplicable || !item.notApplicableReason)) {
    throw new AppError(422, 'Documentá el motivo en una prueba que admite no aplicar')
  }
  if (['PASSED', 'FAILED'].includes(item.outcome) && rule.measurementRequired && !item.measurement) {
    throw new AppError(422, 'Esta prueba requiere una medición con unidad')
  }
}

export async function requireQuality(
  db: Prisma.TransactionClient, unitId: string, authorizationId: string, stage: QualityStage,
  services?: { qualityServiceCode: string | null; finalTemplateId: string | null }[],
) {
  const latest = await db.qualityRun.findFirst({
    where: { workOrderDeviceId: unitId, stage }, orderBy: { revision: 'desc' },
    include: { checks: { select: { required: true, outcome: true,
      sources: { select: { templateItem: { select: { templateVersion: { select: { id: true, serviceCode: true } } } } } },
    } } },
  })
  const label = stage === 'INITIAL' ? 'inicial' : 'final'
  const transition = stage === 'FINAL' ? await db.workOrderStatusHistory.findFirst({
    where: { workOrderDeviceId: unitId, toStatus: 'QUALITY_CHECK' }, orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  }) : null
  const mandatory = latest?.checks.filter(check => check.required) ?? []
  const matches = (check: typeof mandatory[number], service: NonNullable<typeof services>[number]) => check.sources.some(source => {
    const template = source.templateItem.templateVersion
    return service.finalTemplateId ? template.id === service.finalTemplateId : template.serviceCode === service.qualityServiceCode
  })
  const inScope = services ? mandatory.filter(check => services.some(service => matches(check, service))) : mandatory
  if (!latest?.finalizedAt || latest.authorizationId !== authorizationId ||
    (transition && latest.createdAt < transition.createdAt) ||
    !inScope.length || (services && !services.every(service => inScope.some(check => matches(check, service)))) ||
    inScope.some(check => ['PENDING', 'FAILED'].includes(check.outcome))) {
    throw new AppError(422, `Completá las pruebas obligatorias del control ${label} de la autorización vigente`)
  }
  return { id: latest.id, finalizedAt: latest.finalizedAt }
}

export async function qualityUnitRoutes(app: FastifyInstance, options: { directory: string }) {
  await app.register(multipart, { limits: { fileSize: intakePhotoMaxBytes, fields: 0, files: 1, parts: 1 }, throwFileSizeLimit: true })
  app.get<{ Params: Unit }>(base, async req => {
    await intakeUnit(prisma, req.params.id, req.params.wodId, intakeActor(req))
    return { data: await prisma.qualityRun.findMany({
      where: { workOrderDeviceId: req.params.wodId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { checks: { orderBy: { label: 'asc' }, include: {
        sources: { select: { templateItem: { select: { templateVersion: { select: { serviceCode: true, version: true } } } } } },
      } } },
    }) }
  })
  app.post<{ Params: Unit }>(base, async (req, reply) => {
    const parsed = openSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Seleccioná la etapa y la autorización')
    const actor = intakeActor(req)
    const { stage, authorizationId } = parsed.data
    const result = await runOperation(req, async db => {
      const { id, wodId } = req.params
      const auth = await requireAuthorization(db, id, wodId, actor, 'INTERVENTION', authorizationId)
      const unit = await db.workOrderDevice.findUniqueOrThrow({
        where: { id: wodId }, select: { status: true, repairScope: { select: { authorizationId: true } }, device: { select: { deviceType: true } } },
      })
      if ((stage === 'FINAL' && !['QUALITY_CHECK', 'READY_FOR_DELIVERY'].includes(unit.status)) ||
          (stage === 'INITIAL' && ['REPAIRING', 'QUALITY_CHECK', 'READY_FOR_DELIVERY'].includes(unit.status))) {
        throw new AppError(422, 'La etapa de comprobación debe corresponder al estado de la intervención')
      }
      if (stage === 'FINAL' && unit.repairScope?.authorizationId !== authorizationId) {
        throw new AppError(422, 'Seleccioná la autorización usada al iniciar la reparación')
      }
      if (!auth.quoteVersionUnitId) throw new AppError(422, 'Seleccioná el alcance emitido de esta intervención')
      const services = await db.quoteVersionService.findMany({ where: { quoteVersionUnitId: auth.quoteVersionUnitId },
        orderBy: { position: 'asc' }, select: { itemType: true, description: true, qualityServiceCode: true,
          initialTemplateId: true, finalTemplateId: true, commercial: true } })
      const technical = services.filter(service => ['service', 'labor'].includes(service.itemType) ||
        (!service.commercial && service.qualityServiceCode))
      if (!technical.length) throw new AppError(422, 'El alcance carece de servicios con checklist identificado')
      if (await db.qualityRun.findFirst({ where: { authorizationId, stage, finalizedAt: null }, select: { id: true } })) {
        throw new AppError(409, 'Ya existe una ejecución abierta para esta etapa y autorización')
      }
      const checks = new Map<string, {
        checkKey: string; label: string; required: boolean; criteriaSnapshot: z.infer<typeof criteria>; templateIds: string[]
      }>()
      const versions = new Set<string>()
      for (const service of technical) {
        const templateId = stage === 'INITIAL' ? service.initialTemplateId : service.finalTemplateId
        const fromCatalog = service.commercial && typeof service.commercial === 'object' && 'offeringId' in service.commercial
        if (!templateId && (fromCatalog || !service.qualityServiceCode)) {
          throw new AppError(422, `Falta un checklist ${stage === 'INITIAL' ? 'inicial' : 'final'} para ${service.description}. Configuralo y revisá la cotización.`)
        }
        const template = await db.qualityTemplateVersion.findFirst({
          where: { ...(templateId ? { id: templateId } : { serviceCode: service.qualityServiceCode! }),
            deviceType: unit.device.deviceType.trim().toLowerCase(), stage, publishedAt: { not: null } },
          orderBy: { version: 'desc' }, include: { items: { orderBy: { code: 'asc' } } },
        })
        if (!template) throw new AppError(422, `Falta una plantilla publicada para ${service.description} y este tipo de equipo`)
        if (versions.has(template.id)) continue
        versions.add(template.id)
        for (const item of template.items) {
          const rules = criteria.parse(item.criteria)
          const checkKey = digest(JSON.stringify([item.code, item.label, rules]))
          const previous = checks.get(checkKey)
          if (previous) {
            previous.required ||= item.required
            previous.templateIds.push(item.id)
          } else checks.set(checkKey, { checkKey, label: item.label, required: item.required, criteriaSnapshot: rules, templateIds: [item.id] })
        }
      }
      const last = await db.qualityRun.findFirst({ where: { workOrderDeviceId: wodId, stage }, orderBy: { revision: 'desc' },
        select: { revision: true } })
      const run = await db.qualityRun.create({
        data: { workOrderDeviceId: wodId, authorizationId, stage, revision: (last?.revision ?? 0) + 1,
          scopeDigest: digest(JSON.stringify([auth.quoteVersionUnitId, authorizationId, stage, [...versions]])),
          checks: { create: [...checks.values()].map(({ templateIds, ...check }) => ({
            ...check, sources: { create: templateIds.map(templateItemId => ({ templateItemId })) },
          })) },
        }, select: { id: true },
      })
      if (unit.status === 'READY_FOR_DELIVERY') await db.workOrderDevice.update({
        where: { id: wodId }, data: { status: 'QUALITY_CHECK',
          history: { create: { fromStatus: unit.status, toStatus: 'QUALITY_CHECK', notes: 'Nueva ejecución de control final' } } },
      })
      return run
    })
    return reply.code(201).send(result)
  })
  app.patch<{ Params: Check }>(checkPath, async req => {
    const parsed = resultSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Revisá el resultado y la medición')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      const { expectedUpdatedAt, outcome, measurement, notes, notApplicableReason } = parsed.data
      const run = await editableRun(db, req.params, actor, expectedUpdatedAt)
      const check = await db.qualityRunCheck.findFirst({ where: { id: req.params.checkId, runId: run.id } })
      if (!check) throw new AppError(404, 'Prueba no disponible')
      const reason = outcome === 'NOT_APPLICABLE' ? notApplicableReason ?? null : null
      validOutcome({ ...check, outcome, measurement: measurement ?? null, notApplicableReason: reason })
      await db.qualityRunCheck.update({ where: { id: check.id }, data: {
        outcome, measurement: measurement ?? Prisma.DbNull, notes: notes ?? null, notApplicableReason: reason,
      } })
      await db.qualityRun.update({ where: { id: run.id }, data: { updatedAt: stamp(run.updatedAt) } })
      return { id: check.id }
    })
  })
  app.post<{ Params: Run }>(`${runPath}/finalize`, async req => {
    const parsed = expected.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Volvé a cargar la ejecución')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      const run = await editableRun(db, req.params, actor, parsed.data.expectedUpdatedAt)
      const checks = await db.qualityRunCheck.findMany({ where: { runId: run.id }, include: { evidence: true } })
      for (const check of checks) {
        validOutcome(check)
        if (['PASSED', 'FAILED'].includes(check.outcome) && criteria.parse(check.criteriaSnapshot).evidenceRequired) {
          if (check.evidence?.state !== 'AVAILABLE' || check.evidence.purpose !== 'QUALITY') {
            throw new AppError(422, 'Adjuntá la evidencia exigida para las pruebas realizadas')
          }
          await readIntakePhoto(options.directory, check.evidence.storageKey, check.evidence.contentDigest)
        }
      }
      return db.qualityRun.update({ where: { id: run.id },
        data: { finalizedAt: stamp(run.updatedAt), finalizedById: actor }, select: { id: true } })
    })
  })
  app.post<{ Params: Check }>(`${checkPath}/evidence`, async (req, reply) => {
    const actor = intakeActor(req)
    const run = await accessRun(prisma, req.params, actor)
    if (!req.isMultipart()) throw new AppError(400, 'Adjuntá una fotografía de la prueba')
    const part = await req.file()
    if (!part || part.fieldname !== 'file') throw new AppError(400, 'Adjuntá una fotografía de la prueba')
    const bytes = await part.toBuffer()
    const mediaType = imageMime(bytes)
    if (!mediaType || mediaType !== part.mimetype) throw new AppError(400, 'Usá una fotografía JPG, PNG o WebP válida')
    const contentDigest = digest(bytes)
    req.body = { contentDigest, mediaType, length: bytes.length }
    const replay = await replayOperation(req)
    if (replay.found) return reply.code(201).send(replay.response)
    await editableRun(prisma, req.params, actor)
    const check = await prisma.qualityRunCheck.findFirst({ where: { id: req.params.checkId, runId: run.id }, select: { id: true, evidenceId: true } })
    if (!check || check.evidenceId) throw new AppError(409, 'La prueba no está disponible para otra evidencia')
    const storageKey = digest(JSON.stringify([actor, check.id, operationIdentity(req).key, contentDigest]))
    await storeIntakePhoto(options.directory, storageKey, bytes)
    const result = await runOperation(req, async db => {
      const fresh = await editableRun(db, req.params, actor)
      const current = await db.qualityRunCheck.findFirst({ where: { id: check.id, runId: fresh.id }, select: { evidenceId: true } })
      if (!current || current.evidenceId) throw new AppError(409, 'La prueba ya tiene una evidencia')
      const file = await db.privateEvidence.create({ data: {
        workOrderDeviceId: fresh.workOrderDeviceId, purpose: 'QUALITY', state: 'AVAILABLE', availableAt: new Date(),
        byteLength: bytes.length, mediaType, contentDigest, storageKey, uploadedById: actor,
      }, select: { id: true } })
      await db.qualityRunCheck.update({ where: { id: check.id }, data: { evidenceId: file.id } })
      await db.qualityRun.update({ where: { id: fresh.id }, data: { updatedAt: stamp(fresh.updatedAt) } })
      return file
    })
    return reply.code(201).send(result)
  })
  app.get<{ Params: Check }>(`${checkPath}/evidence`, async (req, reply) => {
    const run = await accessRun(prisma, req.params, intakeActor(req))
    const check = await prisma.qualityRunCheck.findFirst({
      where: { id: req.params.checkId, runId: run.id, evidence: { state: 'AVAILABLE', purpose: 'QUALITY' } },
      select: { evidence: { select: { storageKey: true, contentDigest: true, mediaType: true } } },
    })
    if (!check?.evidence) throw new AppError(404, 'Evidencia no disponible')
    const { storageKey, contentDigest, mediaType } = check.evidence
    return reply.type(mediaType).header('Content-Security-Policy', "default-src 'none'")
      .send(await readIntakePhoto(options.directory, storageKey, contentDigest))
  })
}
