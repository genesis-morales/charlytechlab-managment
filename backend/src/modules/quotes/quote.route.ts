import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Prisma, QuoteStatus, PaymentMethod } from '@prisma/client'
import { prisma } from '../../lib/db'
import { runOperation } from '../../lib/operation'
import { AppError } from '../../lib/errors'
import { money, nonNegativeMoney } from '../../lib/validation'
import { digest, intakeActor, intakeGuardMessage, syntheticIntakeDirectory } from '../workorders/intake'
import { quoteDeadline } from './quote-validity'
import { canRecordQuotePayment, issueQuote, latestIssued, requireCurrentQuote, validateQuoteUnits } from './issued-quote'
import { incomeReconciliationRoutes } from './reconciliation.route'
import { checklistPair, validateChecklist } from './commercial-catalog'
import { commercialDraftSchema, jsonInput, prepareCommercial, type CommercialDraft } from './commercial-pricing'

// ---- Schemas ----

const itemSchema = checklistPair.extend({
  description: z.string().trim().min(1),
  itemType: z.enum(['part', 'labor', 'service', 'other']),
  quantity: money.max(99_999_999.99).default(1),
  unitPrice: nonNegativeMoney,
  notes: z.string().optional(),
  position: z.number().int().optional(),
  inventoryItemId: z.string().optional(),
  workOrderDeviceId: z.string().min(1).max(128).optional(),
  qualityServiceCode: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).optional(),
  procurementMode: z.enum(['STOCK', 'NATIONAL', 'IMPORTED']).optional(),
  importCostsCRC: nonNegativeMoney.optional(),
  warrantyPolicy: z.enum(['HARDWARE_MAINTENANCE', 'SOFTWARE_AFFINE']).optional(),
  conceptType: z.enum(['TRANSPORT', 'LICENSE', 'CUSTOM']).optional(),
  warrantyConditions: z.string().trim().max(2000).optional(),
})
type DraftItem = z.infer<typeof itemSchema> & { commercial?: object }

const validity = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional()

const createSchema = z.object({
  workflowVersion: z.literal(1).optional(),
  workOrderId: z.string().optional(),
  customerId: z.string().optional(),
  notes: z.string().optional(),
  terms: z.string().optional(),
  validUntil: validity,
  items: z.array(itemSchema).max(100),
  commercial: commercialDraftSchema.optional(),
})

const updateSchema = z.object({
  expectedUpdatedAt: z.iso.datetime().optional(),
  notes: z.string().optional(),
  terms: z.string().optional(),
  validUntil: validity,
  items: z.array(itemSchema).max(100).optional(),
  commercial: commercialDraftSchema.optional(),
})

const approveSchema = z.object({
  approvedBy: z.string().trim().min(1),
  notes: z.string().optional(),
})

const rejectSchema = z.object({
  reason: z.string().min(1),
})

const paymentSchema = z.object({
  amount: money,
  method: z.enum([PaymentMethod.CASH, PaymentMethod.SINPE, PaymentMethod.BANK_TRANSFER]),
  reference: z.string().trim().max(500).optional(),
  notes: z.string().optional(),
  paidAt: z.string().datetime().optional(),
  transactionId: z.string().min(1).max(128).optional(),
}).strict()

const voidPaymentSchema = z.object({
  reason: z.string().min(1),
})

const paymentTransactionFields = {
  isConfirmed: true, isVoided: true,
} satisfies Prisma.FinancialTransactionSelect

type PaymentTransaction = Prisma.FinancialTransactionGetPayload<{ select: typeof paymentTransactionFields }>

function hasRecordedApproval(quote: { approvedAt: Date | null; approvedBy: string | null }) {
  return Boolean(quote.approvedAt && quote.approvedBy?.trim())
}

function summarizePayments<T extends { amount: Prisma.Decimal; transaction: PaymentTransaction | null; reconciliationId: string | null }>(
  total: Prisma.Decimal, payments: T[],
) {
  let registered = new Prisma.Decimal(0)
  let withConfirmedEntry = new Prisma.Decimal(0)
  let accredited = new Prisma.Decimal(0)
  const data = payments.map(({ transaction, ...payment }) => {
    const ledgerConfirmed = transaction?.isConfirmed === true && !transaction.isVoided
    const fundsVerified = ledgerConfirmed && Boolean(payment.reconciliationId)
    registered = registered.add(payment.amount)
    if (ledgerConfirmed) withConfirmedEntry = withConfirmedEntry.add(payment.amount)
    if (fundsVerified) accredited = accredited.add(payment.amount)
    return { ...payment, ledgerConfirmed, fundsVerified }
  })
  const accountingBalance = total.sub(accredited).toFixed(2)
  const balanceIfReconciled = total.sub(registered).toFixed(2)
  const pendingReconciliation = registered.sub(accredited).toFixed(2)
  const isPaidInFull = total.lte(accredited)
  return {
    data,
    summary: {
      total,
      registered: registered.toFixed(2),
      withConfirmedEntry: withConfirmedEntry.toFixed(2),
      confirmedForQuote: accredited.toFixed(2),
      pendingReconciliation,
      accountingBalance,
      balanceIfReconciled,
      // Keep previous response fields for consumers that have not moved to the explicit totals.
      paid: registered.toFixed(2),
      balance: balanceIfReconciled,
      isPaidInFull,
      verified: accredited.toFixed(2),
      unverified: pendingReconciliation,
      verifiedBalance: accountingBalance,
      isVerifiedInFull: isPaidInFull,
    },
  }
}

// ---- Helpers ----

async function nextQuoteNumber(db: Prisma.TransactionClient): Promise<string> {
  let sequence = (await db.quote.count()) + 1
  const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Costa_Rica' }).format(new Date())
  let number = `COT-${year}-${String(sequence).padStart(4, '0')}`
  while (await db.quote.findUnique({ where: { number }, select: { id: true } })) {
    sequence++
    number = `COT-${year}-${String(sequence).padStart(4, '0')}`
  }
  return number
}

const numberConflict = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' && Array.isArray(error.meta?.target) && error.meta.target.length === 1 && error.meta.target[0] === 'number'

function calcSubtotal(qty: number, unit: number): Prisma.Decimal {
  const subtotal = new Prisma.Decimal(qty).mul(new Prisma.Decimal(unit)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  if (subtotal.gt(9_999_999_999.99)) throw new AppError(422, 'El subtotal supera el límite de la cotización')
  return subtotal
}

function calcTotal(items: { quantity: number; unitPrice: number }[]): Prisma.Decimal {
  const total = items.reduce(
    (acc, i) => acc.add(calcSubtotal(i.quantity, i.unitPrice)),
    new Prisma.Decimal(0),
  )
  if (total.gt(9_999_999_999.99)) throw new AppError(422, 'El total supera el límite de la cotización')
  return total
}

function controlledItemFields(item: z.infer<typeof itemSchema>, workOrderId: string) {
  const { procurementMode, importCostsCRC, warrantyPolicy } = item
  if ((procurementMode !== undefined || importCostsCRC !== undefined) && item.itemType !== 'part') {
    throw new AppError(422, 'El origen y los gastos de compra se registran en el renglón del repuesto')
  }
  if ((procurementMode === 'IMPORTED') !== (importCostsCRC !== undefined) ||
      (importCostsCRC !== undefined && calcSubtotal(item.quantity, item.unitPrice).lt(importCostsCRC))) {
    throw new AppError(422, 'Indicá los gastos de importación incluidos en el subtotal del repuesto')
  }
  if (warrantyPolicy && !['service', 'labor'].includes(item.itemType)) {
    throw new AppError(422, 'Asigná la cobertura al servicio o mano de obra correspondiente')
  }
  return { workOrderId, workOrderDeviceId: item.workOrderDeviceId, qualityServiceCode: item.qualityServiceCode,
    initialTemplateId: item.initialTemplateId, finalTemplateId: item.finalTemplateId,
    procurementMode, importCostsCRC, warrantyPolicy }
}

function itemData(item: DraftItem, idx: number, workOrderId?: string | null) {
  const commercial = item.commercial ?? (item.conceptType || item.warrantyConditions ?
    { conceptType: item.conceptType, warrantyConditions: item.warrantyConditions } : undefined)
  return {
    description: item.description, itemType: item.itemType, quantity: item.quantity, unitPrice: item.unitPrice,
    subtotal: calcSubtotal(item.quantity, item.unitPrice), notes: item.notes,
    position: workOrderId ? idx : item.position ?? idx, inventoryItemId: item.inventoryItemId,
    ...(commercial && { commercial: jsonInput(commercial) }),
    ...(!workOrderId && ['service', 'labor'].includes(item.itemType) && { warrantyPolicy: item.warrantyPolicy }),
    ...(workOrderId && controlledItemFields(item, workOrderId)),
  }
}

async function validateManualChecklists(db: Prisma.TransactionClient, items: DraftItem[]) {
  for (const item of items) {
    if (!item.initialTemplateId && !item.finalTemplateId) continue
    if (!['service', 'labor'].includes(item.itemType)) throw new AppError(422, 'Asigná checklist sólo a un servicio o mano de obra')
    const unit = item.workOrderDeviceId && await db.workOrderDevice.findUnique({ where: { id: item.workOrderDeviceId },
      select: { device: { select: { deviceType: true } } } })
    const device = unit ? unit.device.deviceType : undefined
    await validateChecklist(db, item.initialTemplateId, 'INITIAL', device)
    await validateChecklist(db, item.finalTemplateId, 'FINAL', device)
  }
}

function manualWithCosts(items: DraftItem[], draft: CommercialDraft) {
  return items.map((item, i) => ({ ...item, estimatedCostCRC: draft.manualEstimates?.[i] ?? undefined }))
}

// Snapshot de cotizacion para versionado
async function snapshotQuote(db: Prisma.TransactionClient, quoteId: string) {
  const q = await db.quote.findUnique({
    where: { id: quoteId },
    include: { items: true },
  })
  const lastVersion = await db.quoteVersion.findFirst({
    where: { quoteId },
    orderBy: { version: 'desc' },
    select: { version: true },
  })
  await db.quoteVersion.create({
    data: {
      quoteId,
      version: (lastVersion?.version ?? 0) + 1,
      snapshot: JSON.parse(JSON.stringify(q)) as Prisma.InputJsonValue,
    },
  })
}

export async function quoteRoutes(app: FastifyInstance) {
  const scopedAvailable = Boolean(syntheticIntakeDirectory())
  if (scopedAvailable) await app.register(incomeReconciliationRoutes)
  app.post('/commercial-preview', async req => {
    const parsed = z.object({ items: z.array(itemSchema).max(100), commercial: commercialDraftSchema,
      workOrderId: z.string().optional(), quoteId: z.string().optional() }).strict().safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Revisá los servicios, ajustes e importes del borrador')
    const { items, commercial, workOrderId, quoteId } = parsed.data
    const historical = quoteId ? await prisma.quote.findUnique({ where: { id: quoteId }, select: { workOrderId: true, commercialDraft: true } }) : null
    const previous = historical?.workOrderId === (workOrderId ?? null) ? commercialDraftSchema.safeParse(historical?.commercialDraft).data : null
    const result = await prepareCommercial(prisma, commercial, manualWithCosts(items, commercial), workOrderId, previous)
    return { summary: result.summary, lines: result.lines }
  })
  // GET /api/quotes — lista con filtros
  app.get('/', async (req) => {
    const { q, customerId, workOrderId, status, page = '1', limit = '20' } =
      req.query as Record<string, string>
    const skip = (Number(page) - 1) * Number(limit)

    const where: any = {}
    if (customerId) where.customerId = customerId
    if (workOrderId) where.workOrderId = workOrderId
    if (status) where.status = status
    if (q) {
      where.OR = [
        { number: { contains: q, mode: 'insensitive' } },
        { customer: { name: { contains: q, mode: 'insensitive' } } },
      ]
    }

    const [total, quotes] = await Promise.all([
      prisma.quote.count({ where }),
      prisma.quote.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: Number(limit),
        select: {
          id: true, number: true, status: true, total: true, createdAt: true,
          customer: { select: { id: true, name: true, phone: true } },
          workOrder: { select: { id: true, number: true } },
          _count: { select: { items: true, payments: true } },
        },
      }),
    ])

    return {
      data: quotes,
      meta: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / Number(limit)) },
    }
  })

  // GET /api/quotes/:id — detalle completo
  app.get<{ Params: { id: string } }>('/:id', async (req, reply) => {
    const quote = await prisma.quote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        workOrder: { select: { id: true, number: true } },
        items: { orderBy: { position: 'asc' } },
        payments: { orderBy: { paidAt: 'desc' } },
        versions: { orderBy: { version: 'desc' }, select: { id: true, version: true, createdAt: true, sealedAt: true,
          acceptThrough: true, documentDigest: true, issuedAt: true } },
      },
    })
    if (!quote) return reply.code(404).send({ error: 'Cotización no encontrada' })
    if (!quote.workflowVersion) {
      const versions = await prisma.quoteVersion.findMany({
        where: { quoteId: quote.id }, orderBy: { version: 'desc' }, take: 10,
        select: { id: true, quoteId: true, version: true, snapshot: true, createdAt: true },
      })
      return { ...quote, versions }
    }
    return quote
  })

  app.post('/', async (req, reply) => {
    const body = createSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const quote = await runOperation(req, async (db) => {
      const { workOrderId, customerId, notes, terms, validUntil, items, workflowVersion, commercial } = body.data
      let resolvedCustomerId = customerId
      if (workOrderId) {
        const wo = await db.workOrder.findUnique({
          where: { id: workOrderId }, select: {
            customerId: true, devices: { where: { workflowVersion: { not: null } }, take: 1, select: { id: true } },
          },
        })
        if (!wo) throw new AppError(422, 'Orden de trabajo no disponible')
        if (wo.devices.length && (!workflowVersion || !scopedAvailable)) throw new AppError(422, intakeGuardMessage)
        if (workflowVersion && !wo.devices.length) throw new AppError(422, 'Seleccioná una orden con recepción controlada')
        if (customerId && customerId !== wo.customerId) throw new AppError(422, 'El cliente no coincide con la orden de trabajo')
        resolvedCustomerId = wo.customerId
      }
      if (commercial?.selections.length && workOrderId && !workflowVersion) throw new AppError(422, 'Usá una orden con recepción controlada para cotizar servicios por equipo')
      const priced = commercial ? await prepareCommercial(db, commercial, manualWithCosts(items, commercial), workOrderId) : null
      const writing = [...items, ...(priced?.lines ?? [])]
      if (!writing.length) throw new AppError(422, 'Agregá al menos un renglón')
      if (workflowVersion) {
        if (!workOrderId || !scopedAvailable) throw new AppError(422, 'La cotización por equipo requiere una orden con recepción controlada')
        await validateQuoteUnits(db, workOrderId, writing, intakeActor(req))
        await validateManualChecklists(db, items)
      }
      const created = await db.quote.create({
        data: {
          number: await nextQuoteNumber(db), workOrderId, customerId: resolvedCustomerId, workflowVersion,
          notes, terms, validUntil: validUntil ? quoteDeadline(validUntil) : undefined,
          total: calcTotal(writing), status: QuoteStatus.DRAFT,
          ...(priced && { commercialDraft: jsonInput(commercial), commercialSummary: jsonInput(priced.summary) }),
          items: { create: writing.map((item, idx) => itemData(item, idx, workflowVersion ? workOrderId : undefined)) },
        },
        include: { customer: { select: { id: true, name: true, phone: true } }, items: { orderBy: { position: 'asc' } } },
      })
      return workflowVersion || commercial ? { id: created.id, number: created.number } : created
    }, numberConflict)
    return reply.code(201).send(quote)
  })

  // Versión, ítems y total se actualizan juntos, sin reducir el total por debajo de lo cobrado.
  app.patch<{ Params: { id: string } }>('/:id', async (req, reply) => {
    const body = updateSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const updated = await runOperation(req, async (db) => {
      const existing = await db.quote.findUnique({
        where: { id: req.params.id }, include: { payments: { where: { isVoided: false } } },
      })
      if (!existing) throw new AppError(404, 'Cotización no encontrada')
      const scoped = existing.workflowVersion === 1
      if (scoped && !scopedAvailable) throw new AppError(422, intakeGuardMessage)
      if (existing.status !== QuoteStatus.DRAFT && existing.status !== QuoteStatus.SENT &&
        !(scoped && ['AWAITING_APPROVAL', 'APPROVED'].includes(existing.status))) {
        throw new AppError(422, 'La cotización no se puede editar en su estado actual')
      }
      const { items, validUntil, expectedUpdatedAt, commercial, ...rest } = body.data
      if (existing.commercialDraft && items && !commercial) throw new AppError(422, 'Abrí el cotizador actualizado para revisar los servicios del catálogo')
      if (commercial && !items) throw new AppError(422, 'Enviá los conceptos del borrador para recalcular el catálogo')
      if (commercial?.selections.length && existing.workOrderId && !scoped) throw new AppError(422, 'Usá una orden con recepción controlada para cotizar servicios por equipo')
      if (scoped || existing.commercialDraft || commercial) requireCurrentQuote(existing, expectedUpdatedAt)
      const previous = commercialDraftSchema.safeParse(existing.commercialDraft).data
      const priced = commercial && items ? await prepareCommercial(db, commercial, manualWithCosts(items, commercial), existing.workOrderId, previous) : null
      const writing = items && [...items, ...(priced?.lines ?? [])]
      if (writing && !writing.length) throw new AppError(422, 'Agregá al menos un renglón')
      if (scoped) {
        if (existing.payments.length) throw new AppError(422, 'Revisá los abonos registrados antes de abrir otra revisión')
        const repairing = await db.workOrderDevice.findFirst({
          where: { repairScope: { authorization: { obligation: { quoteId: existing.id } } } }, select: { id: true },
        })
        if (repairing) throw new AppError(422, 'La intervención ya inició. Revisá el cambio de alcance antes de abrir otro borrador')
        if (writing) await validateQuoteUnits(db, existing.workOrderId!, writing, intakeActor(req))
        if (items) await validateManualChecklists(db, items)
      }
      const total = writing ? calcTotal(writing) : existing.total
      const paid = existing.payments.reduce((acc, payment) => acc.add(payment.amount), new Prisma.Decimal(0))
      if (total.lt(paid)) throw new AppError(422, 'El total no puede ser menor que los pagos vigentes')
      if (!scoped) await snapshotQuote(db, existing.id)
      if (writing) {
        await db.quoteItem.deleteMany({ where: { quoteId: existing.id } })
        await db.quoteItem.createMany({ data: writing.map((item, idx) => ({
          quoteId: existing.id, ...itemData(item, idx, scoped ? existing.workOrderId : undefined),
        })) })
      }
      const quote = await db.quote.update({
        where: { id: existing.id },
        data: { ...rest, total, validUntil: validUntil ? quoteDeadline(validUntil) : undefined,
          ...(priced && { commercialDraft: jsonInput(commercial), commercialSummary: jsonInput(priced.summary) }),
          ...(scoped && { status: 'DRAFT', approvedAt: null, approvedBy: null,
            updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)) }) },
        include: { items: { orderBy: { position: 'asc' } }, customer: { select: { id: true, name: true, phone: true } } },
      })
      return scoped || commercial || existing.commercialDraft ? { id: quote.id } : quote
    })
    return { data: updated }
  })

  app.post<{ Params: { id: string } }>('/:id/send', async (req) => {
    const updated = await runOperation(req, async (db) => {
      const existing = await db.quote.findUnique({ where: { id: req.params.id } })
      if (!existing) throw new AppError(404, 'Cotización no encontrada')
      if (existing.workflowVersion) throw new AppError(422, 'Emití una versión identificable desde esta cotización')
      if (existing.commercialDraft) throw new AppError(422, 'La emisión de servicios de catálogo requiere una orden con recepción controlada')
      if (existing.status !== QuoteStatus.DRAFT) throw new AppError(422, 'Solo se puede enviar una cotización en estado Borrador')
      return db.quote.update({ where: { id: existing.id }, data: { status: QuoteStatus.SENT } })
    })
    return { data: updated }
  })

  app.post<{ Params: { id: string } }>('/:id/approve', async (req, reply) => {
    const body = approveSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const updated = await runOperation(req, async (db) => {
      const existing = await db.quote.findUnique({ where: { id: req.params.id } })
      if (!existing) throw new AppError(404, 'Cotización no encontrada')
      if (existing.workflowVersion) throw new AppError(422, 'Registrá la aceptación escrita por versión y equipo')
      if (existing.status !== QuoteStatus.SENT && existing.status !== QuoteStatus.AWAITING_APPROVAL) {
        throw new AppError(422, 'La cotización no está pendiente de aprobación')
      }
      return db.quote.update({
        where: { id: existing.id },
        data: {
          status: QuoteStatus.APPROVED, approvedAt: new Date(), approvedBy: body.data.approvedBy,
          notes: body.data.notes ? [existing.notes, body.data.notes].filter(Boolean).join('\n') : existing.notes,
        },
      })
    })
    return { data: updated }
  })

  app.post<{ Params: { id: string } }>('/:id/versions/issue', async (req, reply) => {
    if (!scopedAvailable) throw new AppError(404, 'Emisión controlada no disponible')
    const body = z.object({ expectedUpdatedAt: z.iso.datetime() }).strict().safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Volvé a cargar el borrador antes de emitir')
    const result = await runOperation(req, db => issueQuote(db, req.params.id, body.data.expectedUpdatedAt, intakeActor(req)))
    return reply.code(201).send(result)
  })

  app.get<{ Params: { id: string; versionId: string } }>('/:id/versions/:versionId', async req => {
    const result = await prisma.quoteVersion.findFirst({
      where: { id: req.params.versionId, quoteId: req.params.id, sealedAt: { not: null } },
      select: { id: true, version: true, issuedAt: true, acceptThrough: true, documentDigest: true, snapshot: true,
        units: { orderBy: { id: 'asc' }, select: { id: true, workOrderDeviceId: true, totalCRC: true,
          services: { orderBy: { position: 'asc' }, select: { id: true, description: true, itemType: true, subtotal: true } },
        } },
      },
    })
    if (!result) throw new AppError(404, 'Versión emitida no disponible')
    return result
  })

  app.get<{ Params: { id: string; versionId: string } }>('/:id/versions/:versionId/document', async (req, reply) => {
    const version = await prisma.quoteVersion.findFirst({
      where: { id: req.params.versionId, quoteId: req.params.id, sealedAt: { not: null } },
      select: { documentHtml: true, documentDigest: true },
    })
    if (!version?.documentHtml || version.documentDigest !== digest(version.documentHtml)) {
      throw new AppError(404, 'Documento emitido no disponible')
    }
    return reply.type('text/html; charset=utf-8')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      .header('Content-Disposition', 'attachment; filename="cotizacion.html"').send(version.documentHtml)
  })

  app.post<{ Params: { id: string } }>('/:id/reject', async (req, reply) => {
    const body = rejectSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const updated = await runOperation(req, async (db) => {
      const existing = await db.quote.findUnique({
        where: { id: req.params.id }, include: { payments: { where: { isVoided: false } } },
      })
      if (!existing) throw new AppError(404, 'Cotización no encontrada')
      if (existing.payments.length || existing.status === 'CONVERTED') throw new AppError(422, 'Revisa los pagos antes de rechazar esta cotización')
      if (existing.status === 'REJECTED' || existing.status === 'EXPIRED') throw new AppError(422, 'La cotización ya está cerrada')
      if (existing.workflowVersion && await db.workOrderDevice.findFirst({
        where: { repairScope: { authorization: { obligation: { quoteId: existing.id } } } }, select: { id: true },
      })) throw new AppError(422, 'La intervención ya inició. Registrá la revisión operativa antes de cerrar la cotización')
      return db.quote.update({
        where: { id: existing.id },
        data: { status: QuoteStatus.REJECTED, rejectedAt: new Date(), rejectedReason: body.data.reason },
      })
    })
    return { data: updated }
  })

  // GET /api/quotes/:id/payments — pagos de la cotizacion
  app.get<{ Params: { id: string } }>('/:id/payments', async (req, reply) => {
    const quote = await prisma.quote.findUnique({
      where: { id: req.params.id },
      select: {
        id: true, total: true, status: true, validUntil: true, workflowVersion: true,
        payments: {
          where: { isVoided: false },
          orderBy: { paidAt: 'desc' },
          include: { transaction: { select: paymentTransactionFields } },
        },
      },
    })
    if (!quote) return reply.code(404).send({ error: 'Cotización no encontrada' })

    const { data, summary } = summarizePayments(quote.total, quote.payments)
    return {
      data,
      summary: {
        ...summary,
        canRegister: (!quote.workflowVersion || scopedAvailable) && await canRecordQuotePayment(prisma, quote) &&
          new Prisma.Decimal(summary.balanceIfReconciled).gt(0),
        canLinkTransaction: false,
      },
    }
  })

  // La suma de pagos se valida contra el mismo snapshot que se confirma.
  app.post<{ Params: { id: string } }>('/:id/payments', async (req, reply) => {
    const body = paymentSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const { amount, method, reference, notes, paidAt, transactionId } = body.data
    if (transactionId) {
      throw new AppError(422, 'La aplicación del asiento está bloqueada hasta poder acreditar su origen y obligación')
    }
    const payment = await runOperation(req, async (db) => {
      const quote = await db.quote.findUnique({
        where: { id: req.params.id }, include: { payments: { where: { isVoided: false }, select: { amount: true } } },
      })
      if (!quote) throw new AppError(404, 'Cotización no encontrada')
      if ((quote.workflowVersion && !scopedAvailable) || !await canRecordQuotePayment(db, quote)) {
        throw new AppError(422, quote.workflowVersion
          ? 'Registrá la aceptación de cada equipo de la versión vigente antes de anotar un abono'
          : 'Solo se pueden registrar abonos en cotizaciones enviadas o aprobadas y vigentes')
      }
      const paid = quote.payments.reduce((acc, item) => acc.add(item.amount), new Prisma.Decimal(0))
      if (paid.add(amount).gt(quote.total)) throw new AppError(422, 'Los abonos registrados superarían el total de la cotización')
      const created = await db.payment.create({
        data: {
          quoteId: quote.id, amount, method, reference, notes,
          paidAt: paidAt ? new Date(paidAt) : undefined,
          ...(quote.workflowVersion && { quoteVersionId: (await latestIssued(db, quote.id))?.id }),
        },
      })
      return { ...created, ledgerConfirmed: false, fundsVerified: false }
    })
    return reply.code(201).send(payment)
  })

  app.post<{ Params: { id: string; payId: string } }>('/:id/payments/:payId/void', async (req, reply) => {
    const body = voidPaymentSchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    const voided = await runOperation(req, async (db) => {
      const payment = await db.payment.findFirst({ where: { id: req.params.payId, quoteId: req.params.id } })
      if (!payment) throw new AppError(404, 'Pago no encontrado')
      if (payment.isVoided) throw new AppError(422, 'El pago ya está anulado')
      if (payment.transactionId) throw new AppError(422, 'El pago tiene un asiento vinculado y requiere conciliación')
      const quote = await db.quote.findUniqueOrThrow({ where: { id: req.params.id } })
      if (quote.status === QuoteStatus.CONVERTED && !hasRecordedApproval(quote)) {
        throw new AppError(422, 'La cotización convertida carece de aprobación registrada y requiere conciliación')
      }
      const updated = await db.payment.update({
        where: { id: payment.id },
        data: { isVoided: true, voidedAt: new Date(), voidReason: body.data.reason },
      })
      if (quote.status === QuoteStatus.CONVERTED) {
        await db.quote.update({ where: { id: quote.id }, data: { status: QuoteStatus.APPROVED } })
      }
      return { data: updated }
    })
    return voided
  })

  // GET /api/quotes/:id/pdf-data — datos para generar PDF/WhatsApp en el frontend
  app.get<{ Params: { id: string } }>('/:id/pdf-data', async (req, reply) => {
    const quote = await prisma.quote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { name: true, phone: true, email: true } },
        workOrder: { select: { number: true } },
        items: { orderBy: { position: 'asc' } },
        payments: { where: { isVoided: false }, include: { transaction: { select: paymentTransactionFields } } },
      },
    })
    if (!quote) return reply.code(404).send({ error: 'Cotización no encontrada' })
    if (quote.workflowVersion) throw new AppError(422, 'Descargá el documento de la versión emitida')

    const { data: payments, summary } = summarizePayments(quote.total, quote.payments)
    return { ...quote, payments, summary }
  })
}
