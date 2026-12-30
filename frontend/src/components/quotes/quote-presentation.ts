import type { PaymentSummary, Quote } from '../../api/quotes'

const dateFormat = new Intl.DateTimeFormat('es-CR', {
  timeZone: 'America/Costa_Rica', dateStyle: 'medium',
})
const dateTimeFormat = new Intl.DateTimeFormat('es-CR', {
  timeZone: 'America/Costa_Rica', dateStyle: 'medium', timeStyle: 'medium',
})
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Costa_Rica', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const moneyFormat = new Intl.NumberFormat('es-CR', {
  style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2,
})

export const fmtQuoteDate = (value: string) => dateFormat.format(new Date(value))
export const fmtQuoteMoney = (value: number | string) => moneyFormat.format(Number(value))

export function fmtQuoteDeadline(value: string) {
  const deadline = new Date(value)
  if (deadline.getUTCMilliseconds() === 999 && timeFormat.format(deadline) === '23:59:59') {
    return `${dateFormat.format(deadline)} (fin del día, hora de Costa Rica)`
  }
  return `${dateTimeFormat.format(deadline)} (hora de Costa Rica)`
}

export const ITEM_TYPE_LABELS: Record<string, string> = {
  part: 'Repuesto', labor: 'Mano de obra', service: 'Servicio', other: 'Otro',
}

export function quoteSettlementLines(summary?: PaymentSummary): string[] {
  if (!summary || typeof summary.pendingReconciliation !== 'string') return ['Saldo por consultar.']
  if (Number(summary.pendingReconciliation) > 0) {
    return [
      `Abonos pendientes de conciliación: ${fmtQuoteMoney(summary.pendingReconciliation)}`,
      `Saldo estimado si se confirman: ${fmtQuoteMoney(summary.balanceIfReconciled)}`,
    ]
  }
  if (Number(summary.confirmedForQuote) > 0) {
    return [
      `Pagos acreditados a la cotización: ${fmtQuoteMoney(summary.confirmedForQuote)}`,
      `Saldo contable: ${fmtQuoteMoney(summary.accountingBalance)}`,
    ]
  }
  return []
}

export function buildWhatsAppText(quote: Quote, summary?: PaymentSummary): string {
  const lines = [`*Cotización ${quote.number} — Charly Tech Lab*`, '']
  if (quote.customer) lines.push(`Cliente: ${quote.customer.name}`)
  if (quote.workOrder) lines.push(`Orden: ${quote.workOrder.number}`)
  lines.push('', '*Detalle:*')
  for (const item of quote.items) {
    const type = ITEM_TYPE_LABELS[item.itemType] ?? item.itemType
    lines.push(`• ${item.description} (${type}) x${item.quantity} = ${fmtQuoteMoney(item.subtotal)}`)
  }
  lines.push('', `*Total de la cotización: ${fmtQuoteMoney(quote.total)}*`, ...quoteSettlementLines(summary))
  if (quote.validUntil) lines.push(`Válida hasta: ${fmtQuoteDeadline(quote.validUntil)}`)
  if (quote.notes) lines.push(`\n_${quote.notes}_`)
  if (quote.terms) lines.push(`\n${quote.terms}`)
  return lines.join('\n')
}
