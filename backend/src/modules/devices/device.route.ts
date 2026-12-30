import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { pagination, recordId } from '../../lib/validation'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { intakeDeviceSelect, syntheticIntakeDirectory } from '../workorders/intake'

export async function deviceRoutes(app: FastifyInstance) {
  app.get('/', async req => {
    if (!syntheticIntakeDirectory()) return { data: [] }
    const parsed = pagination.extend({ customerId: recordId, q: z.string().trim().max(200).optional() }).safeParse(req.query)
    if (!parsed.success) throw new AppError(400, 'Seleccioná un cliente para buscar su equipo')
    const { customerId, q, page, limit } = parsed.data
    const search = q ? { contains: q, mode: 'insensitive' as const } : undefined
    const where = {
      customerId, ownerType: 'CUSTOMER' as const, customer: { isActive: true },
      ...(search && { OR: [{ brand: search }, { model: search }, { serialNumber: search }] }),
    }
    const [total, data] = await prisma.$transaction([
      prisma.device.count({ where }),
      prisma.device.findMany({ where, select: {
        ...intakeDeviceSelect,
        workOrderDevices: {
          where: { workOrder: { customerId }, OR: [
            { workflowVersion: null }, { intakes: { some: { recordedById: (req.user as { sub: string }).sub } } },
          ] },
          orderBy: { createdAt: 'desc' }, take: 10,
          select: { status: true, workOrder: { select: { id: true, number: true, createdAt: true } } },
        },
      }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit, take: limit }),
    ])
    return { data, meta: { total, page, limit, pages: Math.ceil(total / limit) } }
  })
}
