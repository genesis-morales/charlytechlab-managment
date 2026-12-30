import { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { runOperation } from '../../lib/operation'
import { money } from '../../lib/validation'
import { applyBalances } from '../financial/financial.route'
import { digest, intakeActor } from '../workorders/intake'
import { completeQuoteAcceptance, latestIssued } from './issued-quote'

const id = z.string().min(1).max(128)
const reference = z.string().trim().min(1).max(200)
const key = z.string().trim().min(3).max(128).transform(value => value.normalize('NFKC').toUpperCase().replace(/\s+/g, ''))
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9._/-]{2,127}$/))
const proof = z.object({ reference, text: z.string().trim().min(5).max(2000) }).strict()
const distribution = z.array(z.discriminatedUnion('purpose', [
  z.object({ quoteVersionUnitId: id, purpose: z.literal('UNIT_BALANCE'), amount: money }).strict(),
  z.object({ quoteVersionUnitId: id, purpose: z.literal('PART_ADVANCE'), partServiceId: id, amount: money }).strict(),
])).min(1).max(50)
const common = z.object({
  paymentId: id, accountId: id, sourceAmount: money, occurredAt: z.iso.datetime({ offset: true }),
  originEvidence: proof, obligationEvidence: proof, allocations: distribution.optional(),
})
const incomeSchema = z.discriminatedUnion('method', [
  common.extend({ method: z.literal('CASH'), cashFolio: key }).strict(),
  common.extend({ method: z.enum(['SINPE', 'BANK_TRANSFER']), bankMovementKey: key }).strict(),
])
const reversalSchema = z.object({ reference, reason: z.string().trim().min(5).max(1000) }).strict()
type QuoteParams = { id: string }
type PayParams = QuoteParams & { paymentId: string }
const amountOf = (rows: { amountCRC: Prisma.Decimal }[]) => rows.reduce((sum, row) => sum.add(row.amountCRC), new Prisma.Decimal(0))
export const liveAllocation = {
  payment: { isVoided: false, reconciliation: { is: { reversal: { is: null },
    transaction: { isConfirmed: true, isVoided: false } } } },
} satisfies Prisma.PaymentAllocationWhereInput
const applicationSelect = { id: true, quoteId: true, quoteVersionId: true, reconciliationId: true, amount: true, isVoided: true } as const

async function verifyQuote(db: Prisma.TransactionClient, quoteId: string, actor: string) {
  const quote = await db.quote.findUnique({ where: { id: quoteId },
    select: { id: true, status: true, workflowVersion: true, customerId: true } })
  if (!quote?.workflowVersion || !quote.customerId) throw new AppError(404, 'Cotización controlada no disponible')
  const version = await latestIssued(db, quote.id)
  const authorized = version && version.issuedById === actor && quote.status === 'APPROVED' && await completeQuoteAcceptance(db, quote.id)
  if (!version || !authorized) throw new AppError(422, 'Verificá la aceptación escrita de todos los equipos de la versión vigente')
  return { quote, version }
}

async function applyDistribution(db: Prisma.TransactionClient, quoteId: string, versionId: string,
  payment: Prisma.PaymentGetPayload<{ select: typeof applicationSelect }>,
  rows: z.infer<typeof distribution>, actor: string,
) {
  if (payment.isVoided || payment.quoteId !== quoteId || payment.quoteVersionId !== versionId || !payment.reconciliationId) {
    throw new AppError(422, 'Seleccioná un abono acreditado de esta versión')
  }
  const reconciled = await db.incomeReconciliation.findFirst({
    where: { id: payment.reconciliationId, reversal: null, transaction: { isConfirmed: true, isVoided: false } },
    select: { id: true },
  })
  if (!reconciled) throw new AppError(422, 'El ingreso carece de acreditación vigente')
  const prior = await db.paymentAllocation.aggregate({ where: { paymentId: payment.id }, _sum: { amountCRC: true } })
  if (rows.reduce((sum, row) => sum.add(row.amount), prior._sum.amountCRC ?? new Prisma.Decimal(0)).gt(payment.amount)) {
    throw new AppError(422, 'La distribución supera el importe disponible del abono')
  }
  for (const row of rows) {
    const unit = await db.quoteVersionUnit.findFirst({
      where: { id: row.quoteVersionUnitId, quoteId, quoteVersionId: versionId },
      select: { id: true, totalCRC: true },
    })
    if (!unit) throw new AppError(422, 'El equipo pertenece a otra cotización o versión')
    const applied = await db.paymentAllocation.aggregate({
      where: { quoteVersionUnitId: unit.id, ...liveAllocation }, _sum: { amountCRC: true },
    })
    if ((applied._sum.amountCRC ?? new Prisma.Decimal(0)).add(row.amount).gt(unit.totalCRC)) {
      throw new AppError(422, 'La aplicación supera el saldo de este equipo')
    }
    if (row.purpose === 'UNIT_BALANCE') {
      const [ordered, balance] = await Promise.all([
        db.quoteVersionService.aggregate({ where: { quoteVersionUnitId: unit.id, itemType: 'part',
          procurementMode: { in: ['NATIONAL', 'IMPORTED'] } }, _sum: { subtotal: true } }),
        db.paymentAllocation.aggregate({ where: { quoteVersionUnitId: unit.id, purpose: 'UNIT_BALANCE', ...liveAllocation },
          _sum: { amountCRC: true } }),
      ])
      if ((balance._sum.amountCRC ?? new Prisma.Decimal(0)).add(row.amount).gt(unit.totalCRC.sub(ordered._sum.subtotal ?? 0))) {
        throw new AppError(422, 'Aplicá los importes de repuestos de pedido como anticipos del renglón correspondiente')
      }
    }
    if (row.purpose === 'PART_ADVANCE') {
      const service = await db.quoteVersionService.findFirst({
        where: { id: row.partServiceId, quoteVersionUnitId: unit.id, itemType: 'part', procurementMode: { in: ['NATIONAL', 'IMPORTED'] } },
        select: { subtotal: true },
      })
      if (!service) throw new AppError(422, 'Seleccioná un repuesto de pedido de este equipo')
      const advance = await db.paymentAllocation.aggregate({
        where: { partServiceId: row.partServiceId, ...liveAllocation }, _sum: { amountCRC: true },
      })
      if ((advance._sum.amountCRC ?? new Prisma.Decimal(0)).add(row.amount).gt(service.subtotal)) {
        throw new AppError(422, 'El anticipo supera el total cotizado del repuesto')
      }
    }
    await db.paymentAllocation.create({
      data: { paymentId: payment.id, quoteId, quoteVersionId: versionId, reconciliationId: reconciled.id,
        quoteVersionUnitId: unit.id, amountCRC: row.amount, purpose: row.purpose, appliedById: actor,
        partServiceId: row.purpose === 'PART_ADVANCE' ? row.partServiceId : null },
    })
  }
}

export async function requirePartFunding(db: Prisma.TransactionClient, line: {
  id: string; procurementMode: string | null; subtotal: Prisma.Decimal; inventoryItemRef: string | null; quantity: Prisma.Decimal
}) {
  if (line.procurementMode === 'STOCK') {
    const inventory = line.inventoryItemRef && await db.inventoryItem.findUnique({
      where: { id: line.inventoryItemRef }, select: { quantity: true },
    })
    if (!inventory || line.quantity.gt(inventory.quantity)) throw new AppError(422, 'Verificá las existencias del repuesto vinculado')
    return
  }
  if (line.procurementMode !== 'NATIONAL' && line.procurementMode !== 'IMPORTED') {
    throw new AppError(422, 'Definí si el repuesto está en stock, es nacional o es importado en la versión autorizada')
  }
  const { _sum } = await db.paymentAllocation.aggregate({
    where: { partServiceId: line.id, purpose: 'PART_ADVANCE', ...liveAllocation }, _sum: { amountCRC: true },
  })
  if ((_sum.amountCRC ?? new Prisma.Decimal(0)).lt(line.subtotal)) {
    throw new AppError(422, 'Acreditá el anticipo completo del repuesto en el equipo y renglón correctos')
  }
}

export async function incomeReconciliationRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string; reconciliationId: string } }>('/:id/income-reconciliations/:reconciliationId', async req => {
    const entry = await prisma.incomeReconciliation.findFirst({
      where: { id: req.params.reconciliationId, quoteId: req.params.id, verifiedById: intakeActor(req) },
      select: { id: true, occurredAt: true, verifiedAt: true, originEvidenceRef: true, originEvidenceText: true,
        obligationEvidenceRef: true, obligationEvidenceText: true,
        reversal: { select: { reference: true, reason: true, reversedAt: true } } },
    })
    if (!entry) throw new AppError(404, 'Respaldo de conciliación no disponible')
    return entry
  })

  app.post<{ Params: QuoteParams }>('/:id/income-reconciliations', async (req, reply) => {
    const parsed = incomeSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Completá la fuente de verificación, la cuenta receptora y la obligación comercial')
    const data = parsed.data
    if (data.originEvidence.reference === data.obligationEvidence.reference) {
      throw new AppError(422, 'Identificá por separado el respaldo de origen y el de la obligación')
    }
    const actor = intakeActor(req)
    const id = req.params.id
    const result = await runOperation(req, async db => {
      const { quote, version } = await verifyQuote(db, id, actor)
      const payment = await db.payment.findFirst({
        where: { id: data.paymentId, quoteId: id, quoteVersionId: version.id }, include: { transaction: { select: { id: true } } },
      })
      if (!payment || payment.isVoided || payment.method !== data.method || !payment.amount.eq(data.sourceAmount)) {
        throw new AppError(422, 'El ingreso comprobado debe corresponder al abono de la versión y a su medio de pago')
      }
      if (payment.transactionId || payment.reconciliationId) throw new AppError(409, 'El abono ya está vinculado. Revisá el asiento registrado')
      const occurredAt = new Date(data.occurredAt)
      if (occurredAt > new Date()) throw new AppError(422, 'El ingreso comprobado debe haber ocurrido')
      if (!version.issuedAt || occurredAt < version.issuedAt) throw new AppError(422, 'El ingreso antecede a la versión. Requiere revisión de origen')
      const account = await db.financialAccount.findUnique({ where: { id: data.accountId }, select: { isActive: true } })
      if (!account?.isActive) throw new AppError(422, 'Seleccioná una cuenta receptora activa')
      const bankMovementKey = data.method === 'CASH' ? null : data.bankMovementKey
      const cashFolio = data.method === 'CASH' ? data.cashFolio : null
      const movement = bankMovementKey ?? cashFolio!
      const duplicate = await db.incomeReconciliation.findFirst({ where: cashFolio ? { cashFolio } : {
        accountId: data.accountId, bankMovementKey,
      }, select: { id: true } })
      if (duplicate) throw new AppError(409, 'Ese movimiento o folio ya fue registrado')
      const historical = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "FinancialTransaction"
        WHERE upper(regexp_replace(btrim("reference"), '[[:space:]]+', '', 'g')) = ${movement}
          AND (${cashFolio !== null} OR "accountId" = ${data.accountId})
        LIMIT 1`
      if (historical.length) throw new AppError(409, 'La referencia figura en el libro anterior. Requiere revisión con su respaldo')
      const transaction = await db.financialTransaction.create({
        data: { type: 'INCOME', isConfirmed: true, accountId: data.accountId, amount: data.sourceAmount,
          transactedAt: occurredAt, reference: movement, description: 'Ingreso comercial conciliado' },
      })
      const income = await db.incomeReconciliation.create({ data: {
        quoteId: id, customerId: quote.customerId!, transactionId: transaction.id, accountId: data.accountId,
        method: data.method, bankMovementKey, cashFolio, occurredAt, amountCRC: data.sourceAmount, verifiedById: actor,
        originEvidenceRef: data.originEvidence.reference, originEvidenceText: data.originEvidence.text,
        originEvidenceDigest: digest(data.originEvidence.text), obligationEvidenceRef: data.obligationEvidence.reference,
        obligationEvidenceText: data.obligationEvidence.text, obligationEvidenceDigest: digest(data.obligationEvidence.text),
      }, select: { id: true } })
      await applyBalances(db, transaction, 'confirm')
      const linked = await db.payment.update({ where: { id: payment.id },
        data: { transactionId: transaction.id, reconciliationId: income.id }, select: applicationSelect })
      if (data.allocations) await applyDistribution(db, id, version.id, linked, data.allocations, actor)
      return { id: income.id, paymentId: payment.id }
    })
    return reply.code(201).send(result)
  })

  app.post<{ Params: PayParams }>('/:id/payments/:paymentId/allocations', async (req, reply) => {
    const parsed = z.object({ allocations: distribution }).strict().safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'Revisá los equipos e importes de la aplicación')
    const actor = intakeActor(req)
    const result = await runOperation(req, async db => {
      const { version } = await verifyQuote(db, req.params.id, actor)
      const payment = await db.payment.findFirst({ where: { id: req.params.paymentId, quoteId: req.params.id }, select: applicationSelect })
      if (!payment) throw new AppError(404, 'Abono no disponible')
      await applyDistribution(db, req.params.id, version.id, payment, parsed.data.allocations, actor)
      return { id: payment.id }
    })
    return reply.code(201).send(result)
  })

  app.post<{ Params: PayParams }>('/:id/payments/:paymentId/reverse-accreditation', async req => {
    const body = reversalSchema.safeParse(req.body)
    if (!body.success) throw new AppError(400, 'Indicá el respaldo y el motivo de corrección contable')
    const actor = intakeActor(req)
    return runOperation(req, async db => {
      const payment = await db.payment.findFirst({
        where: { id: req.params.paymentId, quoteId: req.params.id, isVoided: false, quoteVersion: { issuedById: actor } },
        include: { reconciliation: { include: { transaction: true, reversal: true } },
          allocations: { include: { obligation: { select: { workOrderDeviceId: true } } } } },
      })
      const income = payment?.reconciliation
      if (!payment || !income || income.reversal || income.transaction.isVoided || !income.transaction.isConfirmed) {
        throw new AppError(422, 'No hay una acreditación vigente para corregir')
      }
      const unitIds = payment.allocations.map(allocation => allocation.obligation.workOrderDeviceId)
      if (await db.workOrderDevice.findFirst({ where: { id: { in: unitIds }, OR: [
        { status: { in: ['REPAIRING', 'QUALITY_CHECK', 'READY_FOR_DELIVERY', 'DELIVERED'] } },
        { status: 'CLOSED', repairScope: { isNot: null } },
        { status: 'CLOSED', handover: { is: null } },
        { partRequests: { some: { OR: [{ purchasedAt: { not: null } }, { status: { not: 'TO_BUY' } }] } } },
      ] }, select: { id: true } })) throw new AppError(422, 'La acreditación se usó en taller y requiere revisión financiera')
      const at = new Date()
      await db.incomeReversal.create({
        data: { reconciliationId: income.id, reason: body.data.reason, reference: body.data.reference, reversedById: actor, reversedAt: at },
      })
      await db.financialTransaction.update({ where: { id: income.transactionId },
        data: { isVoided: true, voidedAt: at, voidReason: 'Corrección de acreditación comercial' } })
      await applyBalances(db, income.transaction, 'void')
      await db.payment.update({ where: { id: payment.id }, data: { isVoided: true, voidedAt: at, voidReason: body.data.reason } })
      return { id: income.id }
    })
  })

  app.get<{ Params: QuoteParams }>('/:id/settlement', async req => {
    const quote = await prisma.quote.findFirst({ where: { id: req.params.id, workflowVersion: 1 }, select: { id: true } })
    if (!quote) throw new AppError(404, 'Liquidación por equipo no disponible')
    const version = await latestIssued(prisma, quote.id)
    if (!version) return { versionId: null, units: [], payments: [] }
    const [units, payments] = await Promise.all([
      prisma.quoteVersionUnit.findMany({ where: { quoteVersionId: version.id }, include: {
        services: { where: { itemType: 'part' }, select: { id: true, description: true, subtotal: true, procurementMode: true } },
        paymentAllocations: { where: liveAllocation, select: { amountCRC: true, purpose: true, partServiceId: true } },
      } }),
      prisma.payment.findMany({ where: { quoteId: quote.id, quoteVersionId: version.id },
        select: { id: true, amount: true, method: true, isVoided: true, reconciliation: {
          select: { id: true, method: true, accountId: true, bankMovementKey: true, cashFolio: true, verifiedAt: true,
            reversal: { select: { reversedAt: true } }, transaction: { select: { isConfirmed: true, isVoided: true } } },
        }, allocations: { select: { amountCRC: true } } },
      }),
    ])
    return { versionId: version.id, units: units.map(unit => {
      const applied = amountOf(unit.paymentAllocations)
      return { id: unit.id, unitId: unit.workOrderDeviceId, totalCRC: unit.totalCRC.toFixed(2), applied: applied.toFixed(2),
        balance: unit.totalCRC.sub(applied).toFixed(2), parts: unit.services.map(part => ({
          ...part, applied: amountOf(unit.paymentAllocations.filter(row => row.partServiceId === part.id)).toFixed(2),
        })) }
    }), payments: payments.map(({ allocations, ...payment }) => {
      const accredited = !payment.isVoided && !payment.reconciliation?.reversal &&
        payment.reconciliation?.transaction.isConfirmed === true && !payment.reconciliation.transaction.isVoided
      return { ...payment, accredited, remaining: accredited ? payment.amount.sub(amountOf(allocations)).toFixed(2) : '0.00' }
    }) }
  })
}
