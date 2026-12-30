import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { useAccounts } from '../../api/financial'
import { intakeError } from '../../api/intakes'
import { type Quote, type AllowedPaymentMethod, PAYMENT_METHOD_LABELS } from '../../api/quotes'
import { Field, fieldClass, intakeButton, primaryIntakeButton } from '../workorders/IntakeFields'
import { fmtQuoteMoney as money } from './quote-presentation'

interface UnitBalance {
  id: string; unitId: string; totalCRC: string; applied: string; balance: string
  parts: { id: string; description: string; subtotal: string; applied: string; procurementMode: string | null }[]
}
interface Receipt {
  id: string; amount: string; method: AllowedPaymentMethod; isVoided: boolean; accredited: boolean; remaining: string
  reconciliation: { id: string; bankMovementKey: string | null; cashFolio: string | null } | null
}
interface Settlement { versionId: string | null; units: UnitBalance[]; payments: Receipt[] }
type Draft = { unitId: string; part: string; amount: string }
const blank = () => ({ unitId: '', part: '', amount: '' })

function ReconciliationEvidence({ quoteId, id }: { quoteId: string; id: string }) {
  const [open, setOpen] = useState(false)
  const entry = useQuery({
    queryKey: ['quotes', quoteId, 'reconciliation-evidence', id], enabled: open, retry: false,
    queryFn: async () => (await api.get<{ originEvidenceRef: string; originEvidenceText: string; obligationEvidenceRef: string;
      obligationEvidenceText: string; reversal: { reason: string; reference: string } | null }>(
      `/quotes/${quoteId}/income-reconciliations/${id}`)).data,
  })
  return <details className="w-full text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-purple-700">Ver respaldo de conciliación</summary>
    {entry.isError && <p role="alert">El respaldo no está disponible.</p>}
    {entry.data && <dl className="space-y-1 break-words">
      <dt className="font-semibold">Origen · {entry.data.originEvidenceRef}</dt><dd>{entry.data.originEvidenceText}</dd>
      <dt className="font-semibold">Obligación · {entry.data.obligationEvidenceRef}</dt><dd>{entry.data.obligationEvidenceText}</dd>
      {entry.data.reversal && <><dt className="font-semibold">Corrección · {entry.data.reversal.reference}</dt><dd>{entry.data.reversal.reason}</dd></>}
    </dl>}
  </details>
}

function ReceiptAction({ mode, quote, payment, units, labels, close }: {
  mode: 'reconcile' | 'allocate' | 'reverse'; quote: Quote; payment: Receipt; units: UnitBalance[]
  labels: Map<string, string>; close: () => void
}) {
  const qc = useQueryClient()
  const { data: accounts } = useAccounts()
  const [accountId, setAccount] = useState('')
  const [movement, setMovement] = useState('')
  const [when, setWhen] = useState('')
  const [amount, setAmount] = useState('')
  const [sourceRef, setSourceRef] = useState('')
  const [source, setSource] = useState('')
  const [obligationRef, setObligationRef] = useState('')
  const [obligation, setObligation] = useState('')
  const [rows, setRows] = useState<Draft[]>(mode === 'allocate' ? [blank()] : [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const actionLabel = { reconcile: 'Acreditar ingreso', allocate: 'Aplicar a equipos', reverse: 'Registrar corrección' }
  function edit(index: number, row: Draft) {
    setRows(current => current.map((item, position) => position === index ? row : item))
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const base = `/quotes/${quote.id}`
    const paymentPath = `${base}/payments/${payment.id}`
    const allocations = rows.map(row => row.part ? { quoteVersionUnitId: row.unitId, partServiceId: row.part,
      purpose: 'PART_ADVANCE', amount: Number(row.amount) } : { quoteVersionUnitId: row.unitId, purpose: 'UNIT_BALANCE', amount: Number(row.amount) })
    try {
      if (mode === 'reverse') await api.post(`${paymentPath}/reverse-accreditation`, { reference: sourceRef, reason: source })
      else if (mode === 'allocate') await api.post(`${paymentPath}/allocations`, { allocations })
      else await api.post(`${base}/income-reconciliations`, {
        paymentId: payment.id, accountId, method: payment.method, sourceAmount: Number(amount),
        occurredAt: new Date(when + '-06:00').toISOString(),
        ...(payment.method === 'CASH' ? { cashFolio: movement } : { bankMovementKey: movement }),
        originEvidence: { reference: sourceRef, text: source }, obligationEvidence: { reference: obligationRef, text: obligation },
        allocations: rows.length ? allocations : undefined,
      })
      await Promise.all([qc.invalidateQueries({ queryKey: ['quotes', quote.id] }), qc.invalidateQueries({ queryKey: ['financial'] })])
      close()
    } catch (cause) { setError(intakeError(cause)) }
    finally { setBusy(false) }
  }
  return <form className="space-y-3 rounded-lg border p-3" onSubmit={submit}>
    <h4 className="text-sm font-semibold">{actionLabel[mode]} · {PAYMENT_METHOD_LABELS[payment.method]} · {money(payment.amount)}</h4>
    {mode === 'reconcile' && <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Cuenta receptora"><select className={fieldClass} value={accountId} onChange={e => setAccount(e.target.value)} required>
        <option value="">Seleccioná la cuenta</option>
        {accounts?.data.filter(account => account.isActive).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select></Field>
      <Field label={payment.method === 'CASH' ? 'Folio interno del efectivo' : 'Identificador estable del movimiento bancario'}>
        <input className={fieldClass} required value={movement} onChange={e => setMovement(e.target.value)} />
      </Field>
      <Field label="Fecha y hora del ingreso en Costa Rica"><input className={fieldClass} type="datetime-local" step={1} required
        value={when} onChange={e => setWhen(e.target.value)} /></Field>
      <Field label="Importe verificado en la fuente"><input className={fieldClass} type="number" min=".01" step=".01" required
        value={amount} onChange={e => setAmount(e.target.value)} /></Field>
    </div>}
    {mode !== 'allocate' && <div className="grid gap-2 sm:grid-cols-2">
      <Field label={mode === 'reverse' ? 'Referencia de la corrección' : 'Referencia del respaldo de origen'}>
        <input className={fieldClass} value={sourceRef} required onChange={e => setSourceRef(e.target.value)} />
      </Field>
      <Field label={mode === 'reverse' ? 'Motivo de la corrección contable' : 'Qué se verificó en la fuente'}>
        <textarea className={fieldClass} value={source} required minLength={5} onChange={e => setSource(e.target.value)} />
      </Field>
      {mode === 'reconcile' && <>
        <Field label="Referencia del respaldo de la obligación">
          <input className={fieldClass} value={obligationRef} required onChange={e => setObligationRef(e.target.value)} />
        </Field>
        <Field label="Cómo se comprobó el vínculo con esta cotización">
          <textarea className={fieldClass} value={obligation} required minLength={5} onChange={e => setObligation(e.target.value)} />
        </Field>
      </>}
    </div>}
    {mode !== 'reverse' && <>
      {rows.map((row, index) => {
        const unit = units.find(unit => unit.id === row.unitId)
        return <fieldset key={index} className="grid gap-2 rounded border p-2 sm:grid-cols-3">
          <legend className="text-xs">Aplicación {index + 1}</legend>
          <Field label="Equipo de esta cotización">
            <select className={fieldClass} required value={row.unitId} onChange={e => edit(index, { ...row, unitId: e.target.value, part: '' })}>
              <option value="">Seleccioná el equipo</option>
              {units.map(unit => <option key={unit.id} value={unit.id}>{labels.get(unit.unitId) ?? 'Equipo'} · {money(unit.balance)}</option>)}
            </select>
          </Field>
          <Field label="Concepto"><select className={fieldClass} value={row.part} onChange={e => edit(index, { ...row, part: e.target.value })}>
            <option value="">Saldo del equipo</option>
            {unit?.parts.filter(part => part.procurementMode && part.procurementMode !== 'STOCK').map(part =>
              <option key={part.id} value={part.id}>Anticipo · {part.description}</option>)}
          </select></Field>
          <Field label="Importe"><input className={fieldClass} type="number" min=".01" step=".01" required value={row.amount}
            onChange={e => edit(index, { ...row, amount: e.target.value })} /></Field>
          <button className={intakeButton} type="button" disabled={mode === 'allocate' && rows.length === 1}
            onClick={() => setRows(rows.filter((_, position) => index !== position))}>Quitar aplicación</button>
        </fieldset>
      })}
      <button className={intakeButton} type="button" disabled={rows.length >= 50} onClick={() => setRows([...rows, blank()])}>Agregar aplicación</button>
    </>}
    <div className="flex flex-wrap gap-2">
      <button className={primaryIntakeButton} type="submit" disabled={busy}>{actionLabel[mode]}</button>
      <button className={intakeButton} type="button" onClick={close}>Cancelar</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>
}

export default function ReconciliationPanel({ quote, labels }: { quote: Quote; labels: Map<string, string> }) {
  const settlement = useQuery({ queryKey: ['quotes', quote.id, 'settlement'], retry: false,
    queryFn: async () => (await api.get<Settlement>(`/quotes/${quote.id}/settlement`)).data })
  const [action, setAction] = useState<{ payment: Receipt; mode: 'reconcile' | 'allocate' | 'reverse' } | null>(null)
  if (settlement.isError) return <p role="status" className="text-sm">La aplicación de fondos por equipo no está disponible.</p>
  if (!settlement.data?.versionId) return null
  const { units, payments } = settlement.data
  return <section className="space-y-3 border-t pt-4">
    <h3 className="font-semibold">Conciliación y saldo por equipo</h3>
    <ul className="space-y-1">
      {units.map(unit => <li key={unit.id} className="rounded border p-2 text-sm">
        <strong>{labels.get(unit.unitId) ?? 'Equipo de la cotización'}</strong> · Aplicado {money(unit.applied)} · Saldo {money(unit.balance)}
        {unit.parts.filter(part => part.procurementMode && part.procurementMode !== 'STOCK').map(part =>
          <p key={part.id}>Anticipo · {part.description} · {money(part.applied)} de {money(part.subtotal)}</p>)}
      </li>)}
    </ul>
    <ul className="space-y-1">
      {payments.map(payment => <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
        <span>{PAYMENT_METHOD_LABELS[payment.method]} · {money(payment.amount)} · {payment.isVoided ? 'Anulado'
          : payment.accredited ? `Acreditado · ${money(payment.remaining)} por aplicar` : 'Por conciliar'}
          {payment.reconciliation && ` · ${payment.reconciliation.bankMovementKey ?? payment.reconciliation.cashFolio}`}</span>
        {!payment.isVoided && <div className="flex flex-wrap gap-2">
          {!payment.accredited && quote.status === 'APPROVED' &&
            <button type="button" className={intakeButton} onClick={() => setAction({ payment, mode: 'reconcile' })}>Verificar ingreso</button>}
          {payment.accredited && <>
            {Number(payment.remaining) > 0 && quote.status === 'APPROVED' &&
              <button type="button" className={intakeButton} onClick={() => setAction({ payment, mode: 'allocate' })}>Aplicar saldo</button>}
            <button type="button" className={intakeButton} onClick={() => setAction({ payment, mode: 'reverse' })}>Corregir acreditación</button>
          </>}
        </div>}
        {payment.reconciliation && <ReconciliationEvidence quoteId={quote.id} id={payment.reconciliation.id} />}
      </li>)}
    </ul>
    {action && <ReceiptAction key={`${action.payment.id}-${action.mode}`} {...action} quote={quote} units={units}
      labels={labels} close={() => setAction(null)} />}
  </section>
}
