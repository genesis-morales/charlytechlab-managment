import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, link, unlink } from 'node:fs/promises'
import path from 'node:path'
import { Prisma, IntakePhotoView } from '@prisma/client'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { config } from '../../lib/config'
import { AppError, errorCode } from '../../lib/errors'

export const intakeWorkflow = 1
export const intakeGuardMessage = 'Esta intervención está habilitada únicamente para recepción.'
export const intakePhotoMaxBytes = 5 * 1024 * 1024
export const intakePhotoLimit = 20
export const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const short = z.string().trim().min(1).max(200)
const note = z.string().trim().max(2000)
const id = z.string().min(1).max(128)
const stage = z.enum(['PICKUP', 'WORKSHOP'])
export const intakePhotoView = z.nativeEnum(IntakePhotoView)
const functionalState = z.enum(['FUNCTIONAL', 'DEFECTIVE', 'NOT_CHECKED', 'NOT_APPLICABLE'])
const condition = z.object({
  physicalCondition: short,
  functions: z.array(z.object({
    name: short, state: functionalState, detail: note.optional(),
  }).strict()).min(1).max(30).refine(
    rows => rows.every(row => row.state !== 'NOT_APPLICABLE' || Boolean(row.detail)),
    'Justificá las funciones que no aplican',
  ),
  internalNotes: note.optional(),
  photoOmissions: z.array(z.object({ view: intakePhotoView, reason: short }).strict()).max(12).default([]),
}).strict()
const accessories = z.array(z.object({
  name: short, quantity: z.number().int().min(1).max(100), condition: short,
}).strict()).max(30)
export const intakeFields = z.object({
  problemReported: note.refine(value => value.length > 0, 'Describí el problema reportado'),
  observations: condition,
  accessories,
}).strict()
const newDevice = z.object({
  deviceType: short, brand: short, model: short, serialNumber: short.optional(),
}).strict()
export const intakeEntry = z.object({
  device: z.union([z.object({ existingDeviceId: id }).strict(), z.object({ newDevice }).strict()]),
  stage,
  records: intakeFields,
}).strict()
export const intakeNewOrder = z.object({
  workflowVersion: z.literal(1), customerId: id, notes: note.optional(),
  receptions: z.array(intakeEntry).min(1).max(20),
}).strict()
export const intakeAnex = z.object({ workflowVersion: z.literal(1), reception: intakeEntry }).strict()
export const newIntakeRevision = intakeFields.extend({ stage, correctionReason: short.optional() })
export type IntakeFields = z.infer<typeof intakeFields>
export type IntakeEntry = z.infer<typeof intakeEntry>
type Client = {id: string; name: string; phone: string | null; isActive: boolean}

export const intakeActor = (req: FastifyRequest) => (req.user as {sub: string}).sub
export const intakeDeviceSelect = { id: true, deviceType: true, brand: true, model: true, serialNumber: true } as const
export const intakeCustomerSelect = { id: true, name: true, phone: true, isActive: true } as const

export function intakeSnapshot(customer: Client, device: Prisma.DeviceGetPayload<{select: typeof intakeDeviceSelect}>) {
  return {
    customerSnapshot: { id: customer.id, name: customer.name, phone: customer.phone },
    equipmentSnapshot: device,
  }
}

export async function intakeUnit(db: Prisma.TransactionClient, orderId: string, unitId: string, actor: string) {
  const unit = await db.workOrderDevice.findFirst({
    where: { id: unitId, workOrderId: orderId, workflowVersion: intakeWorkflow, intakes: { some: { recordedById: actor } } },
    include: { workOrder: { select: { number: true } } },
  })
  if (!unit) throw new AppError(404, 'Recepción no disponible')
  return unit
}

export async function createIntakeUnit(
  db: Prisma.TransactionClient, workOrderId: string, customer: Client, actor: string, entry: IntakeEntry,
) {
  if (!customer.isActive) throw new AppError(422, 'El cliente está inactivo')
  let device: Prisma.DeviceGetPayload<{select: typeof intakeDeviceSelect}>
  if ('existingDeviceId' in entry.device) {
    const selected = await db.device.findFirst({
      where: { id: entry.device.existingDeviceId, customerId: customer.id, ownerType: 'CUSTOMER' },
      select: intakeDeviceSelect,
    })
    if (!selected) throw new AppError(404, 'Equipo no disponible para este cliente')
    const previousVisits = await db.workOrderDevice.findMany({
      where: { deviceId: selected.id },
      select: {
        workflowVersion: true, status: true, handover: { select: { kind: true, sealedAt: true } },
        history: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 2,
          select: { fromStatus: true, toStatus: true },
        },
      },
    })
    const conflict = previousVisits.some(({ workflowVersion, status, handover, history: [last, preceding] }) => {
      if (workflowVersion !== null) {
        const release = handover?.kind === 'REPAIRED' ? 'DELIVERED' : 'CLOSED'
        return !(handover?.sealedAt && status === release && last?.toStatus === release)
      }
      if (status === 'DELIVERED') return last?.toStatus !== 'DELIVERED'
      return !(status === 'CLOSED' && last?.toStatus === 'CLOSED' &&
        last.fromStatus === 'DELIVERED' && preceding?.toStatus === 'DELIVERED')
    })
    if (conflict) throw new AppError(409, 'Revisá la custodia anterior antes de registrar otro ingreso de este equipo')
    device = selected
  } else {
    const identity = entry.device.newDevice
    if (identity.serialNumber && await db.device.findFirst({
      where: { customerId: customer.id, ownerType: 'CUSTOMER', serialNumber: { equals: identity.serialNumber, mode: 'insensitive' } },
      select: { id: true },
    })) throw new AppError(409, 'Ya existe una ficha con esa serie. Revisá cuál corresponde al equipo')
    device = await db.device.create({ data: { ...identity, ownerType: 'CUSTOMER', customerId: customer.id }, select: intakeDeviceSelect })
  }
  const unit = await db.workOrderDevice.create({
    data: {
      workOrderId, deviceId: device.id, workflowVersion: intakeWorkflow, problem: entry.records.problemReported,
      history: { create: { toStatus: 'RECEIVED', notes: 'Ingreso para recepción' } },
    },
    select: { id: true },
  })
  const intake = await db.intakeRecord.create({
    data: {
      workOrderDeviceId: unit.id, recordedById: actor, stage: entry.stage, observedAt: new Date(), revision: 1,
      ...intakeSnapshot(customer, device), ...entry.records,
    },
    select: { id: true },
  })
  return { id: unit.id, intakeId: intake.id }
}

export function syntheticIntakeDirectory(): string | undefined {
  const root = process.env.CTLAB_PRIVATE_INTAKE_DIR
  if (!root || config.nodeEnv !== 'test' || process.env.ISOLATED_DATABASE_TEST !== '1') return undefined
  const url = new URL(config.db.url)
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || !/^\/ctlab_test_[a-f0-9]+$/.test(url.pathname) ||
      process.env.TEST_DATABASE_URL !== config.db.url || process.env.DIRECT_URL !== config.db.url ||
      !path.isAbsolute(root) || path.basename(root) !== 'private-intakes' || !/^ctlab-db-/.test(path.basename(path.dirname(root)))) return undefined
  return root
}

export async function storeIntakePhoto(directory: string, key: string, bytes: Buffer) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, key)
  const temporary = path.join(directory, randomUUID() + '.part')
  await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
  try {
    await link(temporary, file)
  } catch (error) {
    if (errorCode(error) !== 'EEXIST' || !(await readFile(file)).equals(bytes)) throw error
  } finally {
    await unlink(temporary)
  }
}

export async function readIntakePhoto(directory: string, key: string, contentDigest: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new AppError(404, 'Evidencia no disponible')
  const bytes = await readFile(path.join(directory, key)).catch(() => null)
  if (!bytes || digest(bytes) !== contentDigest) throw new AppError(404, 'Evidencia no disponible')
  return bytes
}
