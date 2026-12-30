import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Prisma, WorkOrderDeviceStatus, DeviceOwnerType, PartRequestStatus } from '@prisma/client'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { runOperation } from '../../lib/operation'
import { money } from '../../lib/validation'
import { isValidTransition, canTransitionTo, STATUS_LABELS, TRANSITION_RESTRICTIONS } from './state-machine'
import {
  createIntakeUnit, intakeActor, intakeAnex, intakeCustomerSelect, intakeGuardMessage,
  intakeNewOrder, intakeWorkflow, syntheticIntakeDirectory,
} from './intake'
import { intakeRoutes } from './intake.route'
import { authorizationRoutes, requireAuthorization } from './authorization.route'
import { latestIssued } from '../quotes/issued-quote'
import { qualityUnitRoutes, requireQuality } from './quality.route'
import { handoverRoutes } from './handover.route'
import { requirePartFunding } from '../quotes/reconciliation.route'

const scopedTransitions = ['DIAGNOSING', 'QUOTED', 'AWAITING_APPROVAL', 'APPROVED', 'WAITING_PARTS',
  'REPAIRING', 'QUALITY_CHECK', 'READY_FOR_DELIVERY']

// Helper: convierte un objeto a InputJsonValue de Prisma de forma segura
function toJson(val: Record<string, unknown> | undefined): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (!val) return Prisma.DbNull
  return val as Prisma.InputJsonValue
}

// ---- Schemas ----

const createWorkOrderSchema = z.object({
  customerId: z.string().min(1),
  notes: z.string().optional(),
  devices: z.array(
    z.object({
      // Datos del dispositivo
      deviceType: z.string().min(1),
      brand: z.string().optional(),
      model: z.string().optional(),
      serialNumber: z.string().optional(),
      processor: z.string().optional(),
      ram: z.string().optional(),
      storage: z.string().optional(),
      specs: z.record(z.string(), z.unknown()).optional(),
      physicalCondition: z.string().optional(),
      accessories: z.string().optional(),
      notes: z.string().optional(),
      // Datos de la linea de trabajo
      problem: z.string().min(1, 'Describa el problema reportado'),
    }),
  ).min(1, 'Se requiere al menos un equipo').max(50),
})

const addDeviceSchema = z.object({
  deviceType: z.string().min(1),
  brand: z.string().optional(),
  model: z.string().optional(),
  serialNumber: z.string().optional(),
  processor: z.string().optional(),
  ram: z.string().optional(),
  storage: z.string().optional(),
  physicalCondition: z.string().optional(),
  accessories: z.string().optional(),
  notes: z.string().optional(),
  problem: z.string().min(1),
})

const transitionSchema = z.object({
  toStatus: z.nativeEnum(WorkOrderDeviceStatus),
  notes: z.string().optional(),
  authorizationId: z.string().min(1).max(128).optional(),
})

const diagnosisSchema = z.object({
  testsPerformed: z.string().optional(),
  findings: z.string().optional(),
  diagnosis: z.string().min(1),
  hasCost: z.boolean().default(false),
  diagnosticCost: money.optional(),
  notes: z.string().optional(),
  authorizationId: z.string().min(1).max(128).optional(),
})

const partRequestSchema = z.object({
  description: z.string().min(1),
  supplierId: z.string().optional(),
  purchaseLink: z.string().url().optional().or(z.literal('')),
  priceCRC: money.optional(),
  purchasedAt: z.string().datetime().optional(),
  estimatedArrival: z.string().datetime().optional(),
  notes: z.string().optional(),
  authorizationId: z.string().min(1).max(128).optional(),
})

const partTransitionSchema = z.object({
  toStatus: z.nativeEnum(PartRequestStatus),
  notes: z.string().optional(),
  inventoryItemId: z.string().optional(),
})

const hoursSchema = z.object({
  hoursWorked: z.number().min(0).max(9999.99).refine((value) => new Prisma.Decimal(value).decimalPlaces() <= 2),
})

// ---- Helper: generar numero de orden ----
async function nextOrderNumber(db: Prisma.TransactionClient): Promise<string> {
  const year = new Date().getFullYear()
  const prefix = `OT-${year}-`
  let sequence = (await db.workOrder.count()) + 1
  let number = prefix + String(sequence).padStart(4, '0')
  while (await db.workOrder.findUnique({ where: { number }, select: { id: true } })) {
    sequence++
    number = prefix + String(sequence).padStart(4, '0')
  }
  return number
}

function orderNumberConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' &&
    Array.isArray(error.meta?.target) && error.meta.target.length === 1 && error.meta.target[0] === 'number'
}

export async function workOrderRoutes(app: FastifyInstance) {
  const privateDirectory = syntheticIntakeDirectory()
  app.get('/intake-capabilities', async () => ({ version: privateDirectory ? intakeWorkflow : null, handover: Boolean(privateDirectory) }))
  if (privateDirectory) {
    await app.register(intakeRoutes, { directory: privateDirectory })
    await app.register(authorizationRoutes)
    await app.register(qualityUnitRoutes, { directory: privateDirectory })
    await app.register(handoverRoutes, { directory: privateDirectory })
  }
  // GET /api/workorders — lista paginada
  app.get('/', async (req) => {
    const { q, customerId, status, page = '1', limit = '20' } =
      req.query as Record<string, string>
    const skip = (Number(page) - 1) * Number(limit)

    const where: any = {}
    if (customerId) where.customerId = customerId
    if (q) {
      where.OR = [
        { number: { contains: q, mode: 'insensitive' } },
        { customer: { name: { contains: q, mode: 'insensitive' } } },
      ]
    }
    if (status) {
      where.devices = { some: { status } }
    }

    const [total, orders] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: Number(limit),
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          devices: {
            select: {
              id: true,
              status: true,
              device: {
                select: { id: true, brand: true, model: true, deviceType: true },
              },
            },
          },
        },
      }),
    ])

    return {
      data: orders,
      meta: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / Number(limit)) },
    }
  })

  // GET /api/workorders/:id — orden completa con todo el historial
  app.get<{ Params: { id: string } }>('/:id', async (req, reply) => {
    const order = await prisma.workOrder.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        quotes: {
          select: { id: true, number: true, status: true, total: true, createdAt: true },
        },
        devices: {
          include: {
            device: true,
            history: { orderBy: { createdAt: 'desc' } },
            diagnoses: { orderBy: { createdAt: 'desc' } },
            partRequests: {
              include: {
                supplier: { select: { id: true, name: true } },
                statusHistory: { orderBy: { createdAt: 'desc' } },
              },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    })

    if (!order) return reply.code(404).send({ error: 'Orden no encontrada' })
    return {
      ...order,
      devices: order.devices.map(device => ({
        ...device,
        transitions: canTransitionTo(device.status).map(status => ({
          status, restriction: device.workflowVersion && privateDirectory && scopedTransitions.includes(status)
            ? null : TRANSITION_RESTRICTIONS[status] ?? (device.workflowVersion ? intakeGuardMessage : null),
        })),
      })),
    }
  })

  // POST /api/workorders — crear orden con uno o varios dispositivos
  app.post('/', async (req, reply) => {
    if (req.body && typeof req.body === 'object' && 'workflowVersion' in req.body) {
      if (!privateDirectory) throw new AppError(404, 'Recepción local no disponible')
      const body = intakeNewOrder.safeParse(req.body)
      if (!body.success) throw new AppError(400, 'Revisá la ficha, condición inicial y accesorios de cada equipo')
      const actor = intakeActor(req)
      const result = await runOperation(req, async db => {
        const { customerId, notes, receptions } = body.data
        const customer = await db.customer.findUnique({ where: { id: customerId }, select: intakeCustomerSelect })
        if (!customer) throw new AppError(404, 'Cliente no encontrado')
        const order = await db.workOrder.create({
          data: { customerId, notes, number: await nextOrderNumber(db) }, select: { id: true, number: true },
        })
        const units = []
        for (const entry of receptions) units.push(await createIntakeUnit(db, order.id, customer, actor, entry))
        return { ...order, units }
      }, orderNumberConflict)
      return reply.code(201).send(result)
    }
    const body = createWorkOrderSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const { customerId, notes, devices } = body.data

    const order = await runOperation(req, async (db) => {
      const customer = await db.customer.findUnique({ where: { id: customerId }, select: { id: true } })
      if (!customer) throw new AppError(404, 'Cliente no encontrado')
      return db.workOrder.create({
        data: {
          number: await nextOrderNumber(db),
          customerId,
          notes,
          devices: {
            create: devices.map((d) => ({
              problem: d.problem,
              status: WorkOrderDeviceStatus.RECEIVED,
              device: {
                create: {
                  ownerType: DeviceOwnerType.CUSTOMER,
                  customerId,
                  deviceType: d.deviceType,
                  brand: d.brand,
                  model: d.model,
                  serialNumber: d.serialNumber,
                  processor: d.processor,
                  ram: d.ram,
                  storage: d.storage,
                  specs: toJson(d.specs),
                  physicalCondition: d.physicalCondition,
                  accessories: d.accessories,
                  notes: d.notes,
                },
              },
              history: {
                create: { toStatus: WorkOrderDeviceStatus.RECEIVED, notes: 'Recepción inicial' },
              },
            })),
          },
        },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          devices: {
            include: {
              device: { select: { id: true, brand: true, model: true, deviceType: true } },
            },
          },
        },
      })
    }, orderNumberConflict)

    return reply.code(201).send(order)
  })

  // PATCH /api/workorders/:id — actualizar notas de la orden
  app.patch<{ Params: { id: string } }>('/:id', async (req, reply) => {
    const { notes } = req.body as { notes?: string }
    const existing = await prisma.workOrder.findUnique({
      where: { id: req.params.id }, select: { devices: { where: { workflowVersion: { not: null } }, take: 1, select: { id: true } } },
    })
    if (!existing) return reply.code(404).send({ error: 'Orden no encontrada' })
    if (existing.devices.length) throw new AppError(422, intakeGuardMessage)
    const updated = await prisma.workOrder.update({
      where: { id: req.params.id },
      data: { notes },
    })
    return { data: updated }
  })

  // POST /api/workorders/:id/devices — agregar un equipo a una orden existente
  app.post<{ Params: { id: string } }>('/:id/devices', async (req, reply) => {
    if (req.body && typeof req.body === 'object' && 'workflowVersion' in req.body) {
      if (!privateDirectory) throw new AppError(404, 'Recepción local no disponible')
      const body = intakeAnex.safeParse(req.body)
      if (!body.success) throw new AppError(400, 'Revisá la ficha y la recepción del equipo')
      const actor = intakeActor(req)
      const result = await runOperation(req, async db => {
        const order = await db.workOrder.findFirst({
          where: { id: req.params.id, devices: { some: { workflowVersion: intakeWorkflow, intakes: { some: { recordedById: actor } } } } },
          select: { customer: { select: intakeCustomerSelect } },
        })
        if (!order) throw new AppError(404, 'Orden de recepción no disponible')
        return createIntakeUnit(db, req.params.id, order.customer, actor, body.data.reception)
      })
      return reply.code(201).send(result)
    }
    const body = addDeviceSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

    const wod = await runOperation(req, async (db) => {
      const order = await db.workOrder.findUnique({ where: { id: req.params.id }, select: {
        customerId: true, devices: { where: { workflowVersion: { not: null } }, take: 1, select: { id: true } },
      } })
      if (!order) throw new AppError(404, 'Orden no encontrada')
      if (order.devices.length) throw new AppError(422, intakeGuardMessage)
      const { problem, ...device } = body.data
      return db.workOrderDevice.create({
        data: {
          workOrder: { connect: { id: req.params.id } },
          device: { create: { ...device, ownerType: DeviceOwnerType.CUSTOMER, customerId: order.customerId } },
          problem,
          status: WorkOrderDeviceStatus.RECEIVED,
          history: {
            create: { toStatus: WorkOrderDeviceStatus.RECEIVED, notes: 'Equipo agregado a orden existente' },
          },
        },
        include: { device: true },
      })
    })

    return reply.code(201).send(wod)
  })

  // POST /api/workorders/:id/devices/:wodId/transition — cambiar estado del dispositivo
  app.post<{ Params: { id: string; wodId: string } }>(
    '/:id/devices/:wodId/transition',
    async (req, reply) => {
      const body = transitionSchema.safeParse(req.body)
      if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

      const updated = await runOperation(req, async (db) => {
        const wod = await db.workOrderDevice.findFirst({
          where: { id: req.params.wodId, workOrderId: req.params.id },
          select: { status: true, workflowVersion: true, repairScope: { select: { authorizationId: true } } },
        })
        if (!wod) throw new AppError(404, 'Dispositivo no encontrado en esta orden')
        const { toStatus, notes, authorizationId } = body.data
        if (!isValidTransition(wod.status, toStatus)) {
          throw new AppError(422, `Transición inválida de ${STATUS_LABELS[wod.status]} a ${STATUS_LABELS[toStatus]}`)
        }
        const restriction = TRANSITION_RESTRICTIONS[toStatus]
        if (restriction && (!wod.workflowVersion || !privateDirectory || !scopedTransitions.includes(toStatus))) {
          throw new AppError(422, restriction)
        }
        if (wod.workflowVersion) {
          if (!privateDirectory || !scopedTransitions.includes(toStatus)) {
            throw new AppError(422, intakeGuardMessage)
          }
          if (toStatus === 'QUOTED' || toStatus === 'AWAITING_APPROVAL') {
            const offers = await db.quoteVersionUnit.findMany({ where: {
              workOrderDeviceId: req.params.wodId, version: { sealedAt: { not: null } },
              quote: { status: { in: ['SENT', 'AWAITING_APPROVAL', 'APPROVED'] } },
            }, select: { quoteVersionId: true, quoteId: true } })
            let issued = false
            for (const offer of offers) {
              if ((await latestIssued(db, offer.quoteId))?.id === offer.quoteVersionId) { issued = true; break }
            }
            if (!issued) throw new AppError(422, 'Emití una cotización vigente para este equipo')
          } else {
            const auth = await requireAuthorization(db, req.params.id, req.params.wodId, intakeActor(req),
              toStatus === 'DIAGNOSING' ? 'DIAGNOSIS' : 'INTERVENTION', authorizationId)
            if (toStatus === 'REPAIRING') {
              if (wod.repairScope && wod.repairScope.authorizationId !== auth.id) {
                throw new AppError(422, 'La reparación ya tiene otro alcance. Resolvé la revisión de la intervención')
              }
              await requireQuality(db, req.params.wodId, auth.id, 'INITIAL')
              const parts = await db.quoteVersionService.findMany({
                where: { quoteVersionUnitId: auth.quoteVersionUnitId!, itemType: 'part' },
              })
              for (const part of parts) {
                await requirePartFunding(db, part)
                if (part.procurementMode !== 'STOCK') {
                  const purchase = await db.workAuthorization.findFirst({
                    where: { purchaseServiceId: part.id, kind: 'PURCHASE', revocation: null }, select: { id: true },
                  })
                  if (!purchase) throw new AppError(422, 'La reparación requiere autorización escrita de los repuestos de pedido')
                }
              }
              if (!wod.repairScope) await db.workOrderRepairScope.create({
                data: { workOrderDeviceId: req.params.wodId, authorizationId: auth.id },
              })
            }
            if (['QUALITY_CHECK', 'READY_FOR_DELIVERY'].includes(toStatus) && wod.repairScope?.authorizationId !== auth.id) {
              throw new AppError(422, 'El control final debe corresponder a la autorización usada al iniciar la reparación')
            }
            if (toStatus === 'READY_FOR_DELIVERY') await requireQuality(db, req.params.wodId, auth.id, 'FINAL')
          }
        }
        return db.workOrderDevice.update({
          where: { id: req.params.wodId },
          data: {
            status: toStatus,
            history: { create: { fromStatus: wod.status, toStatus, notes } },
          },
        })
      })

      return { data: updated }
    },
  )

  // POST /api/workorders/:id/devices/:wodId/diagnoses — registrar diagnostico
  app.post<{ Params: { id: string; wodId: string } }>(
    '/:id/devices/:wodId/diagnoses',
    async (req, reply) => {
      const body = diagnosisSchema.safeParse(req.body)
      if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

      const diag = await runOperation(req, async db => {
        const wod = await db.workOrderDevice.findFirst({
          where: { id: req.params.wodId, workOrderId: req.params.id }, select: { workflowVersion: true },
        })
        if (!wod) throw new AppError(404, 'Dispositivo no encontrado')
        const { authorizationId, ...data } = body.data
        if (wod.workflowVersion) {
          if (!privateDirectory) throw new AppError(422, intakeGuardMessage)
          const auth = await requireAuthorization(db, req.params.id, req.params.wodId, intakeActor(req), 'DIAGNOSIS', authorizationId)
          const approvedFee = (auth.scopeSnapshot as { feeCRC: string }).feeCRC
          if (data.hasCost !== new Prisma.Decimal(approvedFee).gt(0) ||
              !new Prisma.Decimal(data.diagnosticCost ?? 0).eq(approvedFee)) {
            throw new AppError(422, 'El costo del diagnóstico debe coincidir con la autorización escrita')
          }
        }
        const result = await db.diagnosis.create({
          data: { workOrderDeviceId: req.params.wodId, ...data, authorizationId: wod.workflowVersion ? authorizationId : undefined },
        })
        return wod.workflowVersion ? { id: result.id } : result
      })
      return reply.code(201).send(diag)
    },
  )

  // GET /api/workorders/:id/devices/:wodId/parts — listar solicitudes de repuesto
  app.get<{ Params: { id: string; wodId: string } }>(
    '/:id/devices/:wodId/parts',
    async (req, reply) => {
      const wod = await prisma.workOrderDevice.findFirst({ where: { id: req.params.wodId, workOrderId: req.params.id }, select: { id: true } })
      if (!wod) return reply.code(404).send({ error: 'Dispositivo no encontrado en esta orden' })
      const parts = await prisma.partRequest.findMany({
        where: { workOrderDeviceId: req.params.wodId },
        include: {
          supplier: { select: { id: true, name: true } },
          statusHistory: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
      })
      return { data: parts }
    },
  )

  // POST /api/workorders/:id/devices/:wodId/parts — agregar solicitud de repuesto
  app.post<{ Params: { id: string; wodId: string } }>(
    '/:id/devices/:wodId/parts',
    async (req, reply) => {
      const body = partRequestSchema.safeParse(req.body)
      if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

      const part = await runOperation(req, async db => {
        const wod = await db.workOrderDevice.findFirst({
          where: { id: req.params.wodId, workOrderId: req.params.id }, select: { workflowVersion: true },
        })
        if (!wod) throw new AppError(404, 'Dispositivo no encontrado')
        let description = body.data.description
        if (wod.workflowVersion) {
          if (!privateDirectory) throw new AppError(422, intakeGuardMessage)
          const auth = await requireAuthorization(db, req.params.id, req.params.wodId, intakeActor(req), 'PURCHASE', body.data.authorizationId)
          const line = auth.purchaseService
          if (!line || body.data.priceCRC === undefined || new Prisma.Decimal(body.data.priceCRC).gt(line.subtotal)) {
            throw new AppError(422, 'El costo del repuesto debe respetar el importe del renglón autorizado')
          }
          if (await db.partRequest.findFirst({ where: { authorization: { purchaseServiceId: line.id } }, select: { id: true } })) {
            throw new AppError(409, 'Ya existe una solicitud para este repuesto autorizado')
          }
          if (body.data.purchasedAt && new Date(body.data.purchasedAt) < auth.acceptedAt) {
            throw new AppError(422, 'La compra debe ser posterior o simultánea a la autorización')
          }
          if (body.data.purchasedAt) await requirePartFunding(db, line)
          description = line.description
        }
        const result = await db.partRequest.create({
        data: {
          workOrderDeviceId: req.params.wodId,
          description,
          authorizationId: wod.workflowVersion ? body.data.authorizationId : undefined,
          supplierId: body.data.supplierId,
          purchaseLink: body.data.purchaseLink || undefined,
          priceCRC: body.data.priceCRC,
          purchasedAt: body.data.purchasedAt ? new Date(body.data.purchasedAt) : undefined,
          estimatedArrival: body.data.estimatedArrival
            ? new Date(body.data.estimatedArrival)
            : undefined,
          notes: body.data.notes,
          statusHistory: {
            create: { toStatus: 'TO_BUY' },
          },
        },
        })
        return wod.workflowVersion ? { id: result.id } : result
      })
      return reply.code(201).send(part)
    },
  )

  // POST /api/workorders/:id/devices/:wodId/parts/:partId/transition — cambiar estado del repuesto
  app.post<{ Params: { id: string; wodId: string; partId: string } }>(
    '/:id/devices/:wodId/parts/:partId/transition',
    async (req, reply) => {
      const body = partTransitionSchema.safeParse(req.body)
      if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

      const updated = await runOperation(req, async (db) => {
        const part = await db.partRequest.findFirst({
          where: { id: req.params.partId, workOrderDeviceId: req.params.wodId, workOrderDevice: { workOrderId: req.params.id } },
          include: { workOrderDevice: { select: { workflowVersion: true } } },
        })
        if (!part) throw new AppError(404, 'Solicitud de repuesto no encontrada')
        const { toStatus, notes, inventoryItemId } = body.data
        if (part.workOrderDevice.workflowVersion) {
          if (!privateDirectory) throw new AppError(422, intakeGuardMessage)
          const auth = await requireAuthorization(db, req.params.id, req.params.wodId, intakeActor(req), 'PURCHASE', part.authorizationId ?? undefined)
          if (inventoryItemId && inventoryItemId !== auth.purchaseService?.inventoryItemRef) {
            throw new AppError(422, 'El artículo de inventario debe coincidir con el repuesto autorizado')
          }
          if (!auth.purchaseService) throw new AppError(422, 'La compra requiere un renglón comprobable')
          if (toStatus !== 'TO_BUY') await requirePartFunding(db, auth.purchaseService)
        }
        if (part.status === toStatus) throw new AppError(422, 'La solicitud ya está en ese estado')
        return db.partRequest.update({
          where: { id: req.params.partId },
          data: {
            status: toStatus,
            notes,
            inventoryItemId,
            ...(part.workOrderDevice.workflowVersion && toStatus !== 'TO_BUY' && !part.purchasedAt
              ? { purchasedAt: new Date() } : {}),
            statusHistory: { create: { fromStatus: part.status, toStatus, notes } },
          },
        })
      })

      return { data: updated }
    },
  )

  // PATCH /api/workorders/:id/devices/:wodId/hours — registrar horas trabajadas (opcional A4)
  app.patch<{ Params: { id: string; wodId: string } }>(
    '/:id/devices/:wodId/hours',
    async (req, reply) => {
      const body = hoursSchema.safeParse(req.body)
      if (!body.success) return reply.code(400).send({ error: body.error.flatten() })

      const wod = await prisma.workOrderDevice.findFirst({
        where: { id: req.params.wodId, workOrderId: req.params.id },
      })
      if (!wod) return reply.code(404).send({ error: 'Dispositivo no encontrado' })
      if (wod.workflowVersion) throw new AppError(422, intakeGuardMessage)

      const updated = await prisma.workOrderDevice.update({
        where: { id: req.params.wodId },
        data: { hoursWorked: body.data.hoursWorked },
      })
      return { data: updated }
    },
  )
}
