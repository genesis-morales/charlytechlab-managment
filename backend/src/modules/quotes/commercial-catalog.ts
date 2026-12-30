import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { runOperation } from '../../lib/operation'
import { nonNegativeMoney, recordId } from '../../lib/validation'

const copy = z.string().trim().max(2000)
const day = z.number().int().min(1).max(365)
export const warrantyPolicyValue = z.enum(['HARDWARE_MAINTENANCE', 'SOFTWARE_AFFINE'])
const activity = z.string().trim().min(1).max(100)
export const checklistPair = z.object({ initialTemplateId: recordId.optional(), finalTemplateId: recordId.optional() })
export const commercialDetails = z.object({
  description: copy, inclusions: copy.optional(), exclusions: copy.optional(),
  activity: activity.optional(), minDays: day.optional(), maxDays: day.optional(), warrantyPolicy: warrantyPolicyValue.optional(),
  warrantyConditions: copy.optional(), executionCost: nonNegativeMoney.optional(), hours: nonNegativeMoney.refine(value => value <= 1000).optional(),
  consumables: nonNegativeMoney.optional(), wear: nonNegativeMoney.optional(), indirect: nonNegativeMoney.optional(),
  quality: z.array(checklistPair.extend({ deviceType: z.string().trim().toLowerCase().min(1).max(100) }).strict()).max(40).optional(),
}).strict().refine(d => (d.minDays === undefined && d.maxDays === undefined) ||
  (d.minDays !== undefined && d.maxDays !== undefined && d.minDays <= d.maxDays), 'Ingresá un rango de días válido')

const input = z.object({
  kind: z.enum(['SERVICE', 'PACKAGE']), name: z.string().trim().min(1).max(160), active: z.boolean().default(true),
  category: z.enum(['MAINTENANCE', 'SOFTWARE', 'HARDWARE', 'DIAGNOSIS']).optional(),
  priceCRC: nonNegativeMoney, details: commercialDetails, members: z.array(recordId).max(20).optional(),
  expectedRevisionId: recordId.optional(),
}).strict()
type OfferingInput = z.infer<typeof input>
type Db = Prisma.TransactionClient

const head = { where: { sealedAt: { not: null } }, orderBy: { version: 'desc' }, take: 1 } as const
const current = { ...head, include: { members: { orderBy: { position: 'asc' }, include: { service: { include: { revisions: head } } } } } } as const

export async function validateChecklist(db: Db, id: string | undefined, stage: 'INITIAL' | 'FINAL', device: string | undefined) {
  if (!id) return
  const valid = device && await db.qualityTemplateVersion.findFirst({
    where: { id, stage, deviceType: device.trim().toLowerCase(), publishedAt: { not: null } }, select: { id: true },
  })
  if (!valid) throw new AppError(422, `Seleccioná un checklist ${stage === 'INITIAL' ? 'inicial' : 'final'} publicado para este tipo de equipo`)
}

async function validateOffering(db: Db, value: OfferingInput) {
  if (value.kind === 'SERVICE') {
    if (!value.category || !value.details.activity || value.members?.length) throw new AppError(422, 'Indicá categoría y actividad del servicio')
    const expected = value.category === 'SOFTWARE' ? 'SOFTWARE_AFFINE' : 'HARDWARE_MAINTENANCE'
    if (value.details.warrantyPolicy && (value.category === 'DIAGNOSIS' || value.details.warrantyPolicy !== expected)) {
      throw new AppError(422, 'La garantía debe corresponder a la política aprobada de esta categoría')
    }
    if (value.category !== 'DIAGNOSIS' && value.details.warrantyPolicy !== expected) {
      throw new AppError(422, 'Seleccioná la garantía aprobada para el servicio')
    }
    const quality = value.details.quality ?? []
    if (new Set(quality.map(item => item.deviceType)).size !== quality.length) throw new AppError(422, 'Usá un checklist por etapa y tipo de equipo')
    for (const pair of quality) {
      await validateChecklist(db, pair.initialTemplateId, 'INITIAL', pair.deviceType)
      await validateChecklist(db, pair.finalTemplateId, 'FINAL', pair.deviceType)
    }
    return
  }
  const members = value.members ?? []
  if (value.category || members.length < 2 || new Set(members).size !== members.length) {
    throw new AppError(422, 'Elegí al menos dos servicios diferentes para el paquete')
  }
  const children = await db.commercialOffering.findMany({ where: { id: { in: members }, kind: 'SERVICE', active: true }, include: { revisions: head } })
  const valid = children.flatMap(child => child.revisions.filter(revision => revision.category !== 'DIAGNOSIS'))
  if (valid.length !== members.length || new Set(valid.map(row => commercialDetails.parse(row.details).activity)).size !== valid.length) {
    throw new AppError(422, 'Los paquetes requieren servicios activos con actividades diferentes. El diagnóstico se cotiza aparte')
  }
  if (valid.reduce((sum, row) => sum.add(row.priceCRC), new Prisma.Decimal(0)).lt(value.priceCRC)) {
    throw new AppError(422, 'El precio especial supera el precio individual acumulado')
  }
}

export async function commercialCatalogRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    const offerings = await prisma.commercialOffering.findMany({ orderBy: { code: 'asc' }, include: { revisions: current } })
    return { data: offerings.flatMap(({ revisions, ...offering }) => revisions.map(revision => {
      const members = revision.members.flatMap(({ service }) => service.revisions.map(row => ({
        id: service.id, revisionId: row.id, name: row.name, priceCRC: row.priceCRC.toFixed(2), active: service.active,
      })))
      const individual = members.reduce((sum, member) => sum.add(member.priceCRC), new Prisma.Decimal(0))
      return { ...offering, revisionId: revision.id, version: revision.version, category: revision.category, name: revision.name,
        priceCRC: revision.priceCRC.toFixed(2), details: revision.details, members,
        available: offering.active && (offering.kind === 'SERVICE' || (members.length === revision.members.length &&
          members.every(member => member.active) && individual.gte(revision.priceCRC))),
        individualCRC: members.length ? individual.toFixed(2) : null,
        savingCRC: members.length ? individual.sub(revision.priceCRC).toFixed(2) : null,
      }
    })) }
  })
  app.get('/checklists', async () => ({ data: (await prisma.qualityTemplateVersion.findMany({
    where: { publishedAt: { not: null } }, orderBy: [{ deviceType: 'asc' }, { publishedAt: 'desc' }],
    select: { id: true, deviceType: true, stage: true, version: true, items: { orderBy: { label: 'asc' }, select: { label: true } } },
  })).map(row => ({ id: row.id, deviceType: row.deviceType, stage: row.stage, version: row.version,
    name: row.items.map(item => item.label).join(' · '),
  })) }))

  async function save(db: Db, value: OfferingInput, offeringId?: string) {
    const existing = offeringId ? await db.commercialOffering.findUnique({ where: { id: offeringId }, include: { revisions: head } }) : null
    if (offeringId && (!existing || existing.kind !== value.kind)) throw new AppError(404, 'Entrada de catálogo no disponible')
    if (existing && existing.revisions[0]?.id !== value.expectedRevisionId) throw new AppError(409, 'La tarifa cambió. Volvé a cargar el catálogo')
    await validateOffering(db, value)
    const offering = existing
      ? await db.commercialOffering.update({ where: { id: existing.id }, data: { active: value.active } })
      : await db.commercialOffering.create({ data: { kind: value.kind, active: value.active, code: randomUUID() } })
    const next = await db.commercialRevision.create({ data: { offeringId: offering.id, version: (existing?.revisions[0]?.version ?? 0) + 1,
      name: value.name, category: value.category, priceCRC: value.priceCRC, details: value.details,
      members: value.members?.length ? { create: value.members.map((serviceId, position) => ({ serviceId, position })) } : undefined,
    }, select: { id: true } })
    await db.commercialRevision.update({ where: { id: next.id }, data: { sealedAt: new Date() } })
    return { id: offering.id, revisionId: next.id }
  }

  app.post('/', async (req, reply) => {
    const value = input.safeParse(req.body)
    if (!value.success) throw new AppError(400, 'Revisá nombre, tarifa, plazo, garantías y costos antes de guardar')
    return reply.code(201).send(await runOperation(req, db => save(db, value.data)))
  })
  app.patch<{ Params: { id: string } }>('/:id', async req => {
    const value = input.safeParse(req.body)
    if (!value.success) throw new AppError(400, 'Revisá nombre, tarifa, plazo, garantías y costos antes de guardar')
    return runOperation(req, db => save(db, value.data, req.params.id))
  })
  app.patch<{ Params: { id: string } }>('/:id/availability', async req => {
    const value = z.object({ active: z.boolean(), expectedRevisionId: recordId, expectedActive: z.boolean() }).strict().safeParse(req.body)
    if (!value.success) throw new AppError(400, 'Revisá el estado actual de la tarifa')
    return runOperation(req, async db => {
      const existing = await db.commercialOffering.findUnique({ where: { id: req.params.id }, include: { revisions: head } })
      if (!existing) throw new AppError(404, 'Entrada de catálogo no disponible')
      if (existing.revisions[0]?.id !== value.data.expectedRevisionId || existing.active !== value.data.expectedActive) {
        throw new AppError(409, 'La tarifa cambió. Volvé a cargar el catálogo')
      }
      return db.commercialOffering.update({ where: { id: existing.id }, data: { active: value.data.active }, select: { id: true, active: true } })
    })
  })
}
