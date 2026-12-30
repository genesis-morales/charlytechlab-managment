import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { isAxiosError } from 'axios'
import QuoteVersionsPanel from './QuoteVersionsPanel'
import ReconciliationPanel from './ReconciliationPanel'
import { useWorkOrder } from '../../api/workorders'
import {
  useQuote,
  useQuotePayments,
  useSendQuote,
  useApproveQuote,
  useRejectQuote,
  useAddPayment,
  useVoidPayment,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_COLORS,
  PAYMENT_METHOD_LABELS,
  ALLOWED_PAYMENT_METHODS,
  type AllowedPaymentMethod,
} from '../../api/quotes'
import {
  buildWhatsAppText, fmtQuoteDate as fmt, fmtQuoteDeadline, fmtQuoteMoney as fmtMoney,
  ITEM_TYPE_LABELS, quoteSettlementLines,
} from './quote-presentation'

function whatsappUrl(phone: string, text: string): string {
  const clean = phone.replace(/\D/g, '')
  const num = clean.startsWith('506') ? clean : `506${clean}`
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`
}
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!
))

// ---- Panel de pagos ----
function PaymentPanel({ quoteId }: { quoteId: string }) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ amount: '', method: 'CASH' as AllowedPaymentMethod, reference: '' })
  const [error, setError] = useState('')
  const { data, isLoading } = useQuotePayments(quoteId)
  const addPayment = useAddPayment()
  const voidPayment = useVoidPayment()

  function showError(cause: unknown) {
    const message = isAxiosError(cause) ? cause.response?.data?.error : undefined
    setError(typeof message === 'string' ? message : 'No se pudo confirmar el resultado. Revisá los pagos antes de reintentar.')
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await addPayment.mutateAsync({
        quoteId,
        amount: Number(form.amount),
        method: form.method,
        reference: form.reference.trim() || undefined,
      })
      setShowForm(false)
      setForm({ amount: '', method: 'CASH', reference: '' })
    } catch (cause) {
      showError(cause)
    }
  }

  if (isLoading) return <p className="text-xs text-gray-400">Cargando pagos…</p>
  if (!data || typeof data.summary.pendingReconciliation !== 'string') {
    return <p className="text-sm text-gray-600">El resumen de conciliación no está disponible.</p>
  }

  const { summary } = data

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold text-gray-800">Pagos</h3>
        {summary.canRegister && (
          <button onClick={() => setShowForm((v) => !v)}
            className="text-sm text-blue-600 hover:underline">
            + Registrar abono pendiente
          </button>
        )}
      </div>

      {/* Resumen financiero */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3">
        {[
          { label: 'Total', value: fmtMoney(summary.total) },
          { label: 'Abonos registrados', value: fmtMoney(summary.registered) },
          { label: 'Abonos con asiento confirmado', value: fmtMoney(summary.withConfirmedEntry) },
          { label: 'Acreditados a esta cotización', value: fmtMoney(summary.confirmedForQuote) },
          { label: 'Abonos por conciliar', value: fmtMoney(summary.pendingReconciliation), highlight: Number(summary.pendingReconciliation) > 0 },
          { label: 'Saldo contable', value: fmtMoney(summary.accountingBalance) },
          { label: 'Saldo si se confirman los abonos', value: fmtMoney(summary.balanceIfReconciled) },
        ].map(({ label, value, highlight }) => (
          <div key={label} className={`rounded-md border p-2 text-center ${highlight ? 'border-orange-200 bg-orange-50' : ''}`}>
            <p className="text-xs text-gray-500">{label}</p>
            <p className="font-bold tabular-nums text-sm">{value}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-600 mb-3">La aplicación de fondos a la cotización requiere comprobar el origen y la obligación.</p>

      {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
      {showForm && summary.canRegister && (
        <form onSubmit={handleAdd} className="border rounded-md p-3 space-y-2 mb-3 bg-green-50">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500">Monto ₡ *</label>
              <input
                type="number" aria-label="Monto del abono" min="0.01" max={summary.balanceIfReconciled} step="0.01" required
                value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                placeholder={`Máx ${fmtMoney(summary.balanceIfReconciled)}`}
                className="w-full border rounded px-2 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-gray-500">Método *</label>
              <select value={form.method} onChange={(e) => setForm((f) => ({ ...f, method: e.target.value as AllowedPaymentMethod }))}
                className="w-full border rounded px-2 py-1.5 text-sm">
                {ALLOWED_PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</option>
                ))}
              </select>
            </div>
          </div>
          <input aria-label="Referencia del pago" type="text" maxLength={500} value={form.reference}
            onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
            placeholder="Referencia (número SINPE, confirmación, etc.)"
            className="w-full border rounded px-2 py-1.5 text-sm" />
          <div className="flex gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs px-2 py-1 border rounded">Cancelar</button>
            <button type="submit" disabled={addPayment.isPending}
              className="text-xs px-2 py-1 bg-green-600 text-white rounded disabled:opacity-50">
              {addPayment.isPending ? 'Guardando…' : 'Registrar'}
            </button>
          </div>
        </form>
      )}

      {data.data.length === 0 && !showForm && (
        <p className="text-sm text-gray-400">Sin pagos registrados.</p>
      )}

      {data.data.map((p) => (
        <div key={p.id} className={`flex items-center justify-between border rounded-md p-2 mb-1 text-sm ${p.isVoided ? 'opacity-40 line-through' : ''}`}>
          <div>
            <span className="font-medium tabular-nums">{fmtMoney(p.amount)}</span>
            <span className="ml-2 text-gray-500">{PAYMENT_METHOD_LABELS[p.method]}</span>
            {p.reference && <span className="ml-2 text-xs text-gray-400">#{p.reference}</span>}
            <span className="ml-2 text-xs text-gray-400">{fmt(p.paidAt)}</span>
            <span className="block text-xs text-gray-600">
              {p.fundsVerified ? 'Fondos acreditados' : p.ledgerConfirmed ? 'Asiento confirmado en el libro · abono por conciliar' : 'Abono por conciliar'}
            </span>
          </div>
          {!p.isVoided && !p.transactionId && (
            <button
              onClick={async () => {
                const reason = prompt('Motivo de anulación:')
                if (!reason) return
                setError('')
                try {
                  await voidPayment.mutateAsync({ quoteId, paymentId: p.id, reason })
                } catch (cause) {
                  showError(cause)
                }
              }}
              className="text-xs text-red-400 hover:text-red-600"
            >
              Anular
            </button>
          )}
          {p.isVoided && p.voidReason && (
            <span className="text-xs text-red-400 no-underline" style={{ textDecoration: 'none' }}>
              {p.voidReason}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

// ---- Detalle principal ----
export default function QuoteDetail({ quoteId }: { quoteId: string }) {
  const navigate = useNavigate()
  const { data: quote, isLoading, isError } = useQuote(quoteId)
  const { data: payData } = useQuotePayments(quoteId)
  const { data: order } = useWorkOrder(quote?.workflowVersion ? quote.workOrderId ?? '' : '')
  const send = useSendQuote()
  const approve = useApproveQuote()
  const reject = useRejectQuote()

  if (isLoading) return <p className="text-sm text-gray-500 p-4">Cargando cotización…</p>
  if (isError || !quote) return <p className="text-sm text-red-500 p-4">Cotización no encontrada.</p>

  const waText = buildWhatsAppText(quote, payData?.summary)
  const waUrl = quote.customer?.phone ? whatsappUrl(quote.customer.phone, waText) : null
  const unitLabels = new Map(order?.devices.map((unit, index) => [unit.id, `Equipo ${index + 1} · ${[
    unit.device.deviceType, unit.device.brand, unit.device.model, unit.device.serialNumber,
  ].filter(Boolean).join(' · ')}`]))

  // ---- PDF simple usando ventana de impresión ----
  function handlePrint() {
    const win = window.open('', '_blank')
    if (!win) return
    win.document.write(`
      <html><head><title>${escapeHtml(quote!.number)}</title>
      <style>
        body{font-family:sans-serif;padding:2rem;max-width:700px;margin:0 auto}
        h1{font-size:1.4rem;margin-bottom:0.2rem}
        p.sub{color:#666;margin-top:0}
        table{width:100%;border-collapse:collapse;margin-top:1rem}
        th{text-align:left;border-bottom:2px solid #ddd;padding:6px 8px;font-size:0.85rem}
        td{padding:6px 8px;border-bottom:1px solid #eee;font-size:0.85rem}
        .right{text-align:right}
        .total{font-size:1.1rem;font-weight:bold;text-align:right;margin-top:1rem}
        .footer{margin-top:2rem;font-size:0.8rem;color:#999}
      </style></head><body>
      <h1>Cotización ${escapeHtml(quote!.number)}</h1>
      <p class="sub">
        ${quote!.customer ? `<strong>${escapeHtml(quote!.customer.name)}</strong> · ${escapeHtml(quote!.customer.phone)}` : ''}
        ${quote!.workOrder ? ` · Orden ${escapeHtml(quote!.workOrder.number)}` : ''}
        <br>Fecha: ${fmt(quote!.createdAt)}
        ${quote!.validUntil ? ` · Válida hasta: ${fmtQuoteDeadline(quote!.validUntil)}` : ''}
      </p>
      <table>
        <tr><th>Descripción</th><th>Tipo</th><th class="right">Cant.</th><th class="right">Precio</th><th class="right">Subtotal</th></tr>
        ${quote!.items.map((it) => `
          <tr>
            <td>${escapeHtml(it.description)}${it.notes ? `<br><small style="color:#999">${escapeHtml(it.notes)}</small>` : ''}</td>
            <td>${escapeHtml(ITEM_TYPE_LABELS[it.itemType] ?? it.itemType)}</td>
            <td class="right">${escapeHtml(String(it.quantity))}</td>
            <td class="right">${fmtMoney(it.unitPrice)}</td>
            <td class="right">${fmtMoney(it.subtotal)}</td>
          </tr>`).join('')}
      </table>
      <p class="total">Total: ${fmtMoney(quote!.total)}</p>
      ${quoteSettlementLines(payData?.summary).map(line => `<p>${line}</p>`).join('')}
      ${quote!.notes ? `<p style="margin-top:1rem;color:#555">${escapeHtml(quote!.notes)}</p>` : ''}
      ${quote!.terms ? `<p style="color:#555">${escapeHtml(quote!.terms)}</p>` : ''}
      <div class="footer">Charly Tech Lab · Quepos, Costa Rica</div>
      </body></html>
    `)
    win.document.close()
    win.print()
  }

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">{quote.number}</h2>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-xs font-medium rounded-full px-2.5 py-0.5 ${QUOTE_STATUS_COLORS[quote.status]}`}>
              {QUOTE_STATUS_LABELS[quote.status]}
            </span>
            {quote.customer && (
              <button onClick={() => navigate(`/clientes/${quote.customer!.id}`)}
                className="text-sm text-blue-700 hover:underline">
                {quote.customer.name}
              </button>
            )}
            {quote.workOrder && (
              <button onClick={() => navigate(`/ordenes/${quote.workOrder!.id}`)}
                className="text-sm text-gray-500 hover:underline">
                {quote.workOrder.number}
              </button>
            )}
          </div>
          <p className="text-xs text-gray-400 mt-1">{fmt(quote.createdAt)}{quote.validUntil && ` · válida hasta ${fmtQuoteDeadline(quote.validUntil)}`}</p>
        </div>

        {/* Acciones */}
        <div className="flex flex-wrap gap-2">
          {/* Exportar PDF */}
          {!quote.workflowVersion && <button onClick={handlePrint}
            className="text-sm px-3 py-1.5 border rounded-md hover:bg-gray-50">
            📄 Imprimir / PDF
          </button>}

          {/* Enviar por WhatsApp */}
          {!quote.workflowVersion && waUrl && (
            <a href={waUrl} target="_blank" rel="noopener noreferrer"
              className="text-sm px-3 py-1.5 border border-green-300 text-green-700 rounded-md hover:bg-green-50">
              💬 Enviar por WhatsApp
            </a>
          )}

          {/* Flujo de estados */}
          {!quote.workflowVersion && quote.status === 'DRAFT' && (
            <button onClick={() => send.mutate(quote.id)}
              disabled={send.isPending}
              className="text-sm px-3 py-1.5 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50">
              Marcar como enviada
            </button>
          )}
          {(quote.status === 'SENT' || quote.status === 'AWAITING_APPROVAL') && (
            <>
              {!quote.workflowVersion && <button
                onClick={async () => {
                  const by = prompt('¿Quién aprobó? (nombre o medio de confirmación)')
                  if (!by) return
                  await approve.mutateAsync({ id: quote.id, approvedBy: by })
                }}
                className="text-sm px-3 py-1.5 bg-teal-600 text-white rounded-md hover:bg-teal-700">
                ✓ Registrar aprobación
              </button>}
              <button
                onClick={async () => {
                  const reason = prompt('Motivo del rechazo:')
                  if (!reason) return
                  await reject.mutateAsync({ id: quote.id, reason })
                }}
                className="text-sm px-3 py-1.5 border border-red-200 text-red-600 rounded-md hover:bg-red-50">
                ✗ Registrar rechazo
              </button>
            </>
          )}

          {(quote.status === 'DRAFT' || (quote.workflowVersion && ['SENT', 'AWAITING_APPROVAL', 'APPROVED'].includes(quote.status))) && (
            <button onClick={() => navigate(`/cotizaciones/${quote.id}/editar`)}
              className="text-sm px-3 py-1.5 border rounded-md hover:bg-gray-50">
              {quote.status === 'DRAFT' ? 'Editar' : 'Revisar precio o alcance'}
            </button>
          )}
        </div>
      </div>

      {quote.workflowVersion === 1 && <QuoteVersionsPanel quote={quote} />}

      {/* Info de aprobacion/rechazo */}
      {(quote.status === 'APPROVED' || quote.status === 'CONVERTED') && quote.approvedBy && (
        <div className="rounded-md bg-teal-50 border border-teal-100 p-3 text-sm text-teal-800">
          ✓ Aprobada por <strong>{quote.approvedBy}</strong>
          {quote.approvedAt && <> el {fmt(quote.approvedAt)}</>}
        </div>
      )}
      {quote.status === 'REJECTED' && quote.rejectedReason && (
        <div className="rounded-md bg-red-50 border border-red-100 p-3 text-sm text-red-800">
          ✗ Rechazada: {quote.rejectedReason}
          {quote.rejectedAt && <span className="ml-1 text-xs">({fmt(quote.rejectedAt)})</span>}
        </div>
      )}

      {/* Tabla de items */}
      {(!quote.workflowVersion || quote.status === 'DRAFT') && <div>
        <h3 className="font-semibold text-gray-800 mb-2">Ítems</h3>
        <div className="rounded-lg border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Descripción</th>
                <th className="px-4 py-2 text-left font-medium">Tipo</th>
                <th className="px-4 py-2 text-right font-medium">Cant.</th>
                <th className="px-4 py-2 text-right font-medium">Precio unit.</th>
                <th className="px-4 py-2 text-right font-medium">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {quote.items.map((it) => (
                <tr key={it.id}>
                  <td className="px-4 py-2">
                    {it.description}
                    {it.workOrderDeviceId && unitLabels.get(it.workOrderDeviceId) &&
                      <p className="text-xs text-gray-600">{unitLabels.get(it.workOrderDeviceId)}</p>}
                    {it.notes && <p className="text-xs text-gray-400">{it.notes}</p>}
                  </td>
                  <td className="px-4 py-2 text-gray-500">{ITEM_TYPE_LABELS[it.itemType] ?? it.itemType}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{it.quantity}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmtMoney(it.unitPrice)}</td>
                  <td className="px-4 py-2 text-right tabular-nums font-medium">{fmtMoney(it.subtotal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-gray-50">
                <td colSpan={4} className="px-4 py-2 text-right font-semibold text-gray-700">Total</td>
                <td className="px-4 py-2 text-right font-bold text-lg tabular-nums">{fmtMoney(quote.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>}

      {/* Notas y terminos */}
      {(!quote.workflowVersion || quote.status === 'DRAFT') && (quote.notes || quote.terms) && (
        <div className="text-sm text-gray-600 space-y-1">
          {quote.notes && <p>{quote.notes}</p>}
          {quote.terms && <p className="text-gray-400 text-xs">{quote.terms}</p>}
        </div>
      )}

      {/* Pagos */}
      <PaymentPanel quoteId={quote.id} />
      {quote.workflowVersion === 1 && <ReconciliationPanel quote={quote} labels={unitLabels} />}
    </div>
  )
}
