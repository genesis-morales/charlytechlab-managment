import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { AppError } from '../../lib/errors'
import { nonNegativeMoney, recordId } from '../../lib/validation'
import { commercialDetails, validateChecklist } from './commercial-catalog'

const D = Prisma.Decimal
const zero = new D(0)
const round = (n: Prisma.Decimal) => n.toDecimalPlaces(2, D.ROUND_HALF_UP)
const sum = (values: Prisma.Decimal[]) => values.reduce((total, n) => total.add(n), zero)
const reason = z.string().trim().min(5).max(500)
const note = z.string().trim().max(2000)
const pct = z.number().min(0).max(100).finite().refine(value => new D(value).decimalPlaces() <= 2)
const selection = z.object({
  revisionId: recordId, memberRevisionIds: z.array(recordId).max(20).optional(), unitId: recordId.optional(),
  adjust: z.object({ kind: z.enum(['PRICE', 'PERCENT', 'AMOUNT', 'COURTESY', 'INCIDENT', 'PROMOTION']),
    value: nonNegativeMoney, reason }).strict().optional(),
  warrantyConditions: note.optional(), warrantyReason: reason.optional(),
}).strict().refine(row => row.warrantyConditions === undefined || Boolean(row.warrantyReason), 'Justificá las condiciones particulares')
export const commercialDraftSchema = z.object({
  selections: z.array(selection).max(40),
  discounts: z.array(z.object({ unitId: recordId, percent: pct, reason }).strict()).max(20).default([]),
  term: z.object({ minDays: z.number().int().min(1).max(365), maxDays: z.number().int().min(1).max(365), reason })
    .strict().refine(value => value.minDays <= value.maxDays).optional(),
  taxCRC: nonNegativeMoney.optional(),
  manualEstimates: z.array(nonNegativeMoney.nullable()).max(100).optional(),
}).strict().refine(value => new Set(value.discounts.map(row => row.unitId)).size === value.discounts.length, 'Usá un descuento por equipo')
export type CommercialDraft = z.infer<typeof commercialDraftSchema>

export type ManualLine = { description: string; itemType: string; quantity: number; unitPrice: number; workOrderDeviceId?: string;
  inventoryItemId?: string; estimatedCostCRC?: number }
type Selected = z.infer<typeof selection>
type Revision = Prisma.CommercialRevisionGetPayload<{ include: {
  offering: { include: { revisions: { select: { id: true } } } }; members: true;
} }>
type ServiceLine = {
  selection: Selected; row: Revision; details: z.infer<typeof commercialDetails>; packageName?: string;
  base: Prisma.Decimal; price: Prisma.Decimal; discount: Prisma.Decimal; cost: Prisma.Decimal | null;
  labor: Prisma.Decimal | null; initialTemplateId?: string; finalTemplateId?: string;
}
const canonical = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
export const discountCap = (count: number) => count < 2 ? 0 : count === 2 ? 10 : count === 3 ? 15 : 20

function adjusted(base: Prisma.Decimal, adjust: Selected['adjust']) {
  if (!adjust) return base
  if (adjust.kind === 'PERCENT' && adjust.value > 100) throw new AppError(422, 'El descuento porcentual debe ser de 0 a 100')
  const value = adjust.kind === 'PERCENT' ? base.mul(new D(1).sub(new D(adjust.value).div(100))) :
    adjust.kind === 'AMOUNT' ? base.sub(adjust.value) : adjust.kind === 'COURTESY' ? zero : new D(adjust.value)
  if (value.isNegative()) throw new AppError(422, 'El ajuste supera el precio del servicio')
  return round(value)
}

function matchedHistory(previous: CommercialDraft | null | undefined, row: Selected) {
  return previous?.selections.some(old => old.revisionId === row.revisionId && old.unitId === row.unitId &&
    JSON.stringify(old.memberRevisionIds ?? []) === JSON.stringify(row.memberRevisionIds ?? [])) ?? false
}

export async function prepareCommercial(db: Prisma.TransactionClient, draft: CommercialDraft, manual: ManualLine[],
  workOrderId?: string | null, previous?: CommercialDraft | null) {
  const requested = [...new Set(draft.selections.flatMap(row => [row.revisionId, ...(row.memberRevisionIds ?? [])]))]
  const revisions = await db.commercialRevision.findMany({ where: { id: { in: requested }, sealedAt: { not: null } },
    include: { offering: { include: { revisions: { where: { sealedAt: { not: null } }, orderBy: { version: 'desc' }, take: 1, select: { id: true } } } },
      members: { orderBy: { position: 'asc' } } },
  })
  const byId = new Map(revisions.map(row => [row.id, row]))
  const units = workOrderId ? await db.workOrderDevice.findMany({ where: { workOrderId },
    select: { id: true, device: { select: { deviceType: true } } } }) : []
  const deviceTypes = new Map(units.map(unit => [unit.id, unit.device.deviceType.trim().toLowerCase()]))
  const lines: ServiceLine[] = []
  const packages: { unitId: string | null; name: string; price: string; saving: string; exclusions?: string; minDays?: number; maxDays?: number }[] = []
  const seen = new Set<string>()

  async function service(row: Revision, item: Selected, price: Prisma.Decimal, packageName?: string) {
    const details = commercialDetails.parse(row.details)
    const scope = item.unitId ?? ''
    const key = `${scope}:${canonical(details.activity ?? row.offering.code)}`
    if (seen.has(key) || manual.some(line => ['service', 'labor'].includes(line.itemType) && (line.workOrderDeviceId ?? '') === scope &&
      canonical(line.description) === canonical(row.name))) throw new AppError(422, `La actividad de ${row.name} ya está cotizada para este equipo`)
    seen.add(key)
    const device = item.unitId ? deviceTypes.get(item.unitId) : undefined
    const templates = details.quality?.find(pair => pair.deviceType === device)
    await validateChecklist(db, templates?.initialTemplateId, 'INITIAL', device)
    await validateChecklist(db, templates?.finalTemplateId, 'FINAL', device)
    const labor = details.hours === undefined ? null : round(new D(details.hours).mul(5000))
    const expenses = [details.executionCost, details.consumables, details.wear, details.indirect]
    const cost = labor === null || expenses.some(value => value === undefined) ? null : sum([labor, ...expenses.map(value => new D(value!))])
    lines.push({ selection: item, row, details, packageName, base: row.priceCRC, price, discount: zero, labor, cost,
      initialTemplateId: templates?.initialTemplateId, finalTemplateId: templates?.finalTemplateId })
  }

  for (const item of draft.selections) {
    if ((item.unitId && !deviceTypes.has(item.unitId)) || (workOrderId && !item.unitId)) throw new AppError(422, 'Seleccioná un equipo de la orden')
    const frozen = matchedHistory(previous, item)
    function read(id: string) {
      const row = byId.get(id)
      if (!row || (!frozen && (!row.offering.active || row.offering.revisions[0]?.id !== id))) {
        throw new AppError(409, 'La tarifa o el paquete cambió. Actualizá la selección desde el catálogo')
      }
      return row
    }
    const row = read(item.revisionId)
    if (row.offering.kind === 'SERVICE') {
      if (item.memberRevisionIds?.length) throw new AppError(422, 'El servicio individual no tiene integrantes')
      await service(row, item, adjusted(row.priceCRC, item.adjust))
      continue
    }
    if (item.adjust || item.warrantyConditions !== undefined) throw new AppError(422, 'El paquete conserva su precio especial y la garantía de cada servicio')
    const memberRows = (item.memberRevisionIds ?? []).map(read)
    if (memberRows.length !== row.members.length || row.members.some((member, index) => memberRows[index]?.offeringId !== member.serviceId)) {
      throw new AppError(422, 'Los servicios deben coincidir con la composición del paquete')
    }
    const reference = sum(memberRows.map(member => member.priceCRC))
    if (row.priceCRC.gt(reference)) throw new AppError(422, 'El precio especial necesita revisión antes de cotizar el paquete')
    let cumulative = zero
    let allocated = zero
    for (const member of memberRows) {
      cumulative = cumulative.add(member.priceCRC)
      const next = reference.isZero() ? zero : round(row.priceCRC.mul(cumulative).div(reference))
      await service(member, item, next.sub(allocated), row.name)
      allocated = next
    }
    const details = commercialDetails.parse(row.details)
    packages.push({ unitId: item.unitId ?? null, name: row.name, price: row.priceCRC.toFixed(2), saving: reference.sub(row.priceCRC).toFixed(2),
      exclusions: details.exclusions, minDays: details.minDays, maxDays: details.maxDays })
  }
  if (lines.length + manual.length > 100) throw new AppError(422, 'La cotización admite hasta 100 renglones')

  const manualPrices = manual.map(row => round(new D(row.quantity).mul(row.unitPrice)))
  const stock = await db.inventoryItem.findMany({ where: { id: { in: manual.flatMap(row => row.inventoryItemId ? [row.inventoryItemId] : []) } },
    select: { id: true, costPrice: true } })
  const stockCosts = new Map(stock.map(row => [row.id, row.costPrice]))
  const manualCosts = manual.map(row => row.estimatedCostCRC === undefined
    ? row.itemType === 'part' && row.inventoryItemId ? stockCosts.get(row.inventoryItemId)?.mul(row.quantity) ?? null : null
    : new D(row.estimatedCostCRC))
  const subtotal = sum([...lines.map(line => line.price), ...manualPrices])
  const tax = draft.taxCRC === undefined ? null : new D(draft.taxCRC)
  if (tax?.gt(subtotal)) throw new AppError(422, 'Los tributos estimados superan el importe de la cotización')
  const perUnit: { unitId: string; count: number; referencePercent: number; appliedPercent: number;
    referenceSaving: string; appliedSaving: string; margin: string | null }[] = []
  const warnings: string[] = []
  const taxesFor = (amount: Prisma.Decimal) => tax && !subtotal.isZero() ? round(tax.mul(amount).div(subtotal)) : tax
  for (const unitId of [...new Set(lines.flatMap(line => line.selection.unitId ? [line.selection.unitId] : []))]) {
    const group = lines.filter(line => line.selection.unitId === unitId)
    const eligible = group.filter(line => !line.packageName && !line.selection.adjust && line.row.category !== 'DIAGNOSIS')
    const referencePercent = discountCap(eligible.length)
    const choice = draft.discounts.find(value => value.unitId === unitId)
    if (choice && choice.percent > referencePercent) throw new AppError(422, 'El descuento supera el máximo de servicios individuales de ese equipo')
    const manualIndexes = manual.flatMap((line, index) => line.workOrderDeviceId === unitId ? [index] : [])
    const groupCosts = [...group.map(line => line.cost), ...manualIndexes.map(index => manualCosts[index])]
    const estimated = groupCosts.every(cost => cost !== null) ? sum(groupCosts as Prisma.Decimal[]) : null
    const before = sum([...group.map(line => line.price), ...manualIndexes.map(index => manualPrices[index])])
    const warrantySales = sum(group.filter(line => line.details.warrantyPolicy).map(line => line.price))
    const eligibleTotal = sum(eligible.map(line => line.price))
    const marginAt = (percent: number) => {
      if (estimated === null || tax === null) return null
      const discount = sum(eligible.map(line => round(line.price.mul(percent).div(100))))
      const net = before.sub(discount).sub(taxesFor(before) ?? 0)
      if (!net.isPositive()) return null
      const reserve = round(warrantySales.sub(discount).mul('0.05'))
      return net.sub(estimated).sub(reserve).div(net).mul(100)
    }
    const maximumMargin = marginAt(referencePercent)
    let automatic = 0
    if (!choice && referencePercent && marginAt(0)?.gte(20)) {
      let low = 0, high = referencePercent * 100
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (marginAt(mid / 100)?.gte(20)) low = mid
        else high = mid - 1
      }
      automatic = low / 100
    }
    const appliedPercent = choice?.percent ?? automatic
    const appliedMargin = marginAt(appliedPercent)
    if (referencePercent && !choice && appliedPercent !== referencePercent) warnings.push(maximumMargin === null
      ? `El ${referencePercent}% es una referencia. Faltan datos para validar el margen.`
      : `El descuento de referencia del ${referencePercent}% compromete el margen mínimo del 20%.`)
    if (choice && appliedPercent && (appliedMargin === null || appliedMargin.lt(20))) {
      warnings.push(appliedMargin === null ? 'Descuento aplicado por decisión administrativa. El margen queda pendiente de calcular.'
        : 'Descuento aplicado por excepción. El margen estimado es inferior al 20%.')
    }
    for (const line of eligible) line.discount = round(line.price.mul(appliedPercent).div(100))
    perUnit.push({ unitId, count: eligible.length, referencePercent, appliedPercent, referenceSaving: round(eligibleTotal.mul(referencePercent).div(100)).toFixed(2),
      appliedSaving: sum(eligible.map(line => line.discount)).toFixed(2), margin: appliedMargin?.toFixed(2) ?? null })
  }
  if (draft.discounts.some(choice => !perUnit.some(unit => unit.unitId === choice.unitId))) throw new AppError(422, 'El descuento debe pertenecer a un equipo con servicios cotizados')
  const discount = sum(lines.map(line => line.discount))
  const prices = lines.map(line => line.price.sub(line.discount))
  const total = subtotal.sub(discount)
  if (tax?.gt(total)) throw new AppError(422, 'Los tributos estimados superan el total con descuento')
  const allCosts = [...lines.map(line => line.cost), ...manualCosts]
  const estimated = allCosts.every(value => value !== null) ? sum(allCosts as Prisma.Decimal[]) : null
  const labor = lines.every(line => line.labor !== null) ? sum(lines.map(line => line.labor!)) : null
  const reserve = round(sum(prices.filter((_, i) => lines[i].details.warrantyPolicy)).mul('0.05'))
  const net = tax === null ? null : total.sub(tax)
  const profit = !net || estimated === null ? null : net.sub(estimated).sub(reserve)
  const margin = profit && net?.isPositive() ? profit.div(net).mul(100) : null
  if (margin?.lt(20)) warnings.push('El margen estimado de la cotización es inferior al mínimo del 20%.')
  if (lines.some(line => line.selection.unitId && line.row.category !== 'DIAGNOSIS' && (!line.initialTemplateId || !line.finalTemplateId))) {
    warnings.push('Hay servicios sin checklist publicado. Revisá los vínculos antes de iniciar los trabajos.')
  }
  const writeLines = lines.map((line, i) => ({ description: line.row.name,
    itemType: line.row.category === 'HARDWARE' ? 'labor' as const : line.row.category === 'DIAGNOSIS' ? 'other' as const : 'service' as const,
    quantity: 1, unitPrice: prices[i].toNumber(), workOrderDeviceId: line.selection.unitId,
    qualityServiceCode: line.row.offering.code, initialTemplateId: line.initialTemplateId, finalTemplateId: line.finalTemplateId,
    warrantyPolicy: line.details.warrantyPolicy,
    commercial: { offeringId: line.row.offeringId, revisionId: line.row.id, category: line.row.category,
      description: line.details.description, inclusions: line.details.inclusions, exclusions: line.details.exclusions,
      warrantyConditions: [line.details.warrantyConditions, line.selection.warrantyConditions].filter(Boolean).join('\n') || undefined,
      minDays: line.details.minDays, maxDays: line.details.maxDays, packageName: line.packageName,
      original: line.base.toFixed(2), applied: prices[i].toFixed(2), difference: line.base.sub(prices[i]).toFixed(2),
    },
  }))
  return { lines: writeLines, total, summary: { subtotal: subtotal.toFixed(2), packageSaving: sum(packages.map(p => new D(p.saving))).toFixed(2),
    discount: discount.toFixed(2), total: total.toFixed(2), packages, units: perUnit, warnings, term: draft.term,
    economics: { income: total.toFixed(2), net: net?.toFixed(2) ?? null, cost: estimated?.toFixed(2) ?? null,
      labor: labor?.toFixed(2) ?? null, reserve: reserve.toFixed(2), profit: profit?.toFixed(2) ?? null, margin: margin?.toFixed(2) ?? null,
      minimum: 20, target: 25, tax: tax?.toFixed(2) ?? null },
  } }
}

export const jsonInput = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
