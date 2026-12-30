import { Prisma } from '@prisma/client'
import { AppError } from '../../lib/errors'
import { digest, intakeWorkflow } from '../workorders/intake'
import { isQuoteValidAt } from './quote-validity'

const workingStatuses = ['RECEIVED', 'DIAGNOSING', 'QUOTED', 'AWAITING_APPROVAL', 'APPROVED', 'WAITING_PARTS',
  'REPAIRING', 'QUALITY_CHECK', 'READY_FOR_DELIVERY'] as const
const openStatuses = [...workingStatuses]
const pendingStatuses = ['SENT', 'AWAITING_APPROVAL', 'APPROVED'] as const

export async function receptionReady(db: Prisma.TransactionClient, orderId: string, unitId: string, actor?: string) {
  const unit = await db.workOrderDevice.findFirst({
    where: { id: unitId, workOrderId: orderId, workflowVersion: intakeWorkflow, status: { in: openStatuses } },
    select: {
      intakes: {
        where: { stage: 'WORKSHOP', ...(actor && { recordedById: actor }) },
        orderBy: { revision: 'desc' }, take: 1, select: { finalizedAt: true, copyDigest: true },
      },
    },
  })
  if (!unit) throw new AppError(404, 'Equipo no disponible para este trámite')
  if (!unit.intakes[0]?.finalizedAt || !unit.intakes[0].copyDigest) {
    throw new AppError(422, 'Finalizá la recepción en taller de este equipo')
  }
}

export async function validateQuoteUnits(db: Prisma.TransactionClient, orderId: string, items: { workOrderDeviceId?: string }[], actor: string) {
  const ids = new Set<string>()
  for (const item of items) {
    if (!item.workOrderDeviceId) throw new AppError(422, 'Asigná cada renglón a un equipo de la orden')
    ids.add(item.workOrderDeviceId)
  }
  for (const id of ids) await receptionReady(db, orderId, id, actor)
}

export const latestIssued = (db: Prisma.TransactionClient, quoteId: string) => db.quoteVersion.findFirst({
  where: { quoteId, sealedAt: { not: null } }, orderBy: { version: 'desc' },
})

export function requireCurrentQuote(current: { updatedAt: Date }, expected: string | undefined) {
  if (!expected || new Date(expected).getTime() !== current.updatedAt.getTime()) {
    throw new AppError(409, 'La cotización cambió. Volvé a cargarla')
  }
}

const formatDate = new Intl.DateTimeFormat('es-CR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Costa_Rica' })
const formatMoney = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' })
const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const procurementLabel = { STOCK: 'En existencias', NATIONAL: 'Pedido nacional', IMPORTED: 'Pedido importado' }
const warrantyLabel = { HARDWARE_MAINTENANCE: 'Hardware o mantenimiento', SOFTWARE_AFFINE: 'Software o afines' }

export async function issueQuote(db: Prisma.TransactionClient, quoteId: string, expected: string, actor: string) {
  const quote = await db.quote.findUnique({
    where: { id: quoteId },
    include: {
      customer: { select: { name: true, isActive: true } }, workOrder: { select: { number: true } },
      items: { orderBy: [{ position: 'asc' }, { id: 'asc' }], include: {
        unit: { select: { id: true, device: { select: { deviceType: true, brand: true, model: true, serialNumber: true } } } },
      } },
    },
  })
  if (!quote || !quote.workflowVersion || !quote.workOrder || !quote.workOrderId || !quote.customerId || !quote.customer?.isActive) {
    throw new AppError(404, 'Cotización controlada no disponible')
  }
  requireCurrentQuote(quote, expected)
  if (quote.status !== 'DRAFT') throw new AppError(409, 'La cotización ya se emitió o cambió de estado')
  const now = new Date()
  if (!quote.validUntil || !isQuoteValidAt(quote.validUntil, now)) {
    throw new AppError(422, 'Seleccioná una fecha de vigencia que permita aceptar la oferta')
  }
  if (quote.items.length === 0) throw new AppError(422, 'Agregá al menos un renglón')
  await validateQuoteUnits(db, quote.workOrderId, quote.items.map(item => ({ workOrderDeviceId: item.workOrderDeviceId ?? undefined })), actor)
  const { _max } = await db.quoteVersion.aggregate({ where: { quoteId }, _max: { version: true } })
  const version = (_max.version ?? 0) + 1
  const groups = new Map<string, { label: string; items: typeof quote.items }>()
  for (const item of quote.items) {
    if (!item.unit) throw new AppError(422, 'Un renglón no tiene un equipo válido')
    const { id, device } = item.unit
    const prior = groups.get(id)
    if (prior) prior.items.push(item)
    else groups.set(id, { label: [device.deviceType, device.brand, device.model, device.serialNumber].filter(Boolean).join(' · '), items: [item] })
  }
  const units = [...groups].map(([id, group], index) => ({
    unitId: id, label: `Equipo ${index + 1} · ${group.label}`,
    totalCRC: group.items.reduce((sum, item) => sum.add(item.subtotal), new Prisma.Decimal(0)).toFixed(2),
    items: group.items.map((item, position) => ({
      position, description: item.description, itemType: item.itemType, notes: item.notes,
      quantity: item.quantity.toFixed(2), unitPrice: item.unitPrice.toFixed(2), subtotal: item.subtotal.toFixed(2),
      inventoryItemRef: item.inventoryItemId,
      qualityServiceCode: item.qualityServiceCode,
      procurementMode: item.procurementMode,
      importCostsCRC: item.importCostsCRC?.toFixed(2) ?? null,
      warrantyPolicy: item.warrantyPolicy,
      commercial: item.commercial ?? undefined,
      initialTemplateId: item.initialTemplateId,
      finalTemplateId: item.finalTemplateId,
    })),
  }))
  const total = quote.total.toFixed(2)
  const folio = `${quote.number} · v${version}`
  const summary = quote.commercialSummary as { term?: { minDays: number; maxDays: number }; discount?: string;
    packages?: { unitId: string | null; name: string; price: string; saving: string; exclusions?: string; minDays?: number; maxDays?: number }[] } | null
  const termLabel = (min?: number, max?: number) => min && max ? ` · Plazo estimado ${min === max ? min : `${min}–${max}`} ${max === 1 ? 'día hábil' : 'días hábiles'}` : ''
  const body = units.map(unit => `<section><h2>${esc(unit.label)}</h2>${(summary?.packages ?? []).filter(item => item.unitId === unit.unitId)
    .map(item => `<p>${esc(item.name)} · Precio especial ${formatMoney.format(Number(item.price))} · Ahorro ${formatMoney.format(Number(item.saving))}${termLabel(item.minDays, item.maxDays)}${item.exclusions ? `<br>${esc(item.exclusions)}` : ''}</p>`).join('')}
    <ul>${unit.items.map(item => {
      const details = item.commercial as { inclusions?: string; exclusions?: string; description?: string; warrantyConditions?: string;
        packageName?: string; minDays?: number; maxDays?: number } | undefined
      const content = [details?.description, details?.inclusions, details?.exclusions, details?.warrantyConditions, item.notes].filter(Boolean)
      return `<li>${esc(item.description)} · ${item.quantity} × ${formatMoney.format(Number(item.unitPrice))} · ${formatMoney.format(Number(item.subtotal))}${details?.packageName ? ` · ${esc(details.packageName)}` : ''}${item.procurementMode ? ` · ${procurementLabel[item.procurementMode]}` : ''}${item.importCostsCRC !== null ? ` · Gastos de importación incluidos ${formatMoney.format(Number(item.importCostsCRC))}` : ''}${item.warrantyPolicy ? ` · ${warrantyLabel[item.warrantyPolicy]}` : ''}${termLabel(details?.minDays, details?.maxDays)}${content.map(text => `<p>${esc(text!)}</p>`).join('')}</li>`
    }).join('')}</ul><p>Subtotal del equipo ${formatMoney.format(Number(unit.totalCRC))}</p></section>`).join('')
  const documentHtml = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(folio)}</title><style>body{max-width:720px;margin:2rem auto;padding:0 1rem;font:16px system-ui;color:#241533}p,li{overflow-wrap:anywhere;white-space:pre-wrap}</style><h1>Cotización ${esc(folio)}</h1><p>Charly Tech Lab · ${esc(quote.workOrder.number)} · ${esc(quote.customer.name)}</p><p>Emitida ${formatDate.format(now)} · Aceptar hasta ${formatDate.format(quote.validUntil)} (Costa Rica)${termLabel(summary?.term?.minDays, summary?.term?.maxDays)}</p>${body}${Number(summary?.discount) > 0 ? `<p>Descuento multiservicio ${formatMoney.format(Number(summary?.discount))}</p>` : ''}<p><strong>Total ${formatMoney.format(Number(total))}</strong></p>${quote.notes ? `<p>${esc(quote.notes)}</p>` : ''}${quote.terms ? `<p>${esc(quote.terms)}</p>` : ''}</html>`
  const record = await db.quoteVersion.create({
    data: {
      quoteId, version, issuedAt: now, issuedById: actor, acceptThrough: quote.validUntil,
      documentHtml, documentDigest: digest(documentHtml), templateVersion: 'quote-es-1',
      ...(quote.commercialDraft && { commercialAudit: { draft: quote.commercialDraft, summary: quote.commercialSummary, issuedById: actor } }),
      snapshot: { folio, issuedAt: now.toISOString(), acceptThrough: quote.validUntil.toISOString(),
        customer: quote.customer.name, order: quote.workOrder.number, total, notes: quote.notes, terms: quote.terms,
        units: units.map(unit => ({ ...unit, items: unit.items.map(({ initialTemplateId, finalTemplateId, ...item }) => item) })),
        ...(summary && { packages: summary.packages ?? [], discount: summary.discount ?? '0.00',
          ...(summary.term && { deliveryTerm: { minDays: summary.term.minDays, maxDays: summary.term.maxDays } }) }),
      },
    },
    select: { id: true },
  })
  for (const unit of units) {
    await db.quoteVersionUnit.create({ data: {
      quoteVersionId: record.id, quoteId, workOrderId: quote.workOrderId, customerId: quote.customerId,
      workOrderDeviceId: unit.unitId, totalCRC: unit.totalCRC, services: { create: unit.items.map(({ commercial, ...item }) => ({
        ...item, ...(commercial && { commercial }),
      })) },
    } })
  }
  await db.quoteVersion.update({ where: { id: record.id }, data: { sealedAt: now } })
  await db.quote.update({
    where: { id: quoteId }, data: { status: 'SENT', updatedAt: new Date(Math.max(now.getTime(), quote.updatedAt.getTime() + 1)) },
  })
  return { id: record.id, version }
}

export async function completeQuoteAcceptance(db: Prisma.TransactionClient, quoteId: string) {
  const version = await latestIssued(db, quoteId)
  if (!version) return undefined
  const units = await db.quoteVersionUnit.findMany({
    where: { quoteVersionId: version.id },
    select: { authorizations: {
      where: { kind: 'INTERVENTION', revocation: null, acceptedAt: { gte: version.issuedAt!, lte: version.acceptThrough! } },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }], take: 1, select: { acceptedAt: true, acceptedByRef: true },
    } },
  })
  if (!units.length || units.some(unit => unit.authorizations.length === 0)) return undefined
  return units.flatMap(unit => unit.authorizations).sort((left, right) => right.acceptedAt.getTime() - left.acceptedAt.getTime())[0]
}

export async function canRecordQuotePayment(db: Prisma.TransactionClient, quote: {
  id: string; workflowVersion: number | null; status: string; validUntil: Date | null
}) {
  if (quote.workflowVersion) return quote.status === 'APPROVED' && Boolean(await completeQuoteAcceptance(db, quote.id))
  return pendingStatuses.some(status => status === quote.status) && isQuoteValidAt(quote.validUntil)
}
