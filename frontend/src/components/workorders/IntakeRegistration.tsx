import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useCustomer, useCustomers } from '../../api/customers'
import { appendIntakeUnit, intakeError, openIntakeOrder } from '../../api/intakes'
import { blankIntake, Field, fieldClass, IntakeUnitFields, intakeButton, primaryIntakeButton } from './IntakeFields'

export function IntakeRegistration() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [customerId, setCustomerId] = useState(params.get('clienteId') ?? '')
  const [query, setQuery] = useState('')
  const [notes, setNotes] = useState('')
  const [rows, setRows] = useState([{ key: 1, value: blankIntake() }])
  const [nextKey, setNextKey] = useState(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const customer = useCustomer(customerId)
  const customers = useCustomers({ q: query.trim() || undefined, limit: 10, active: 'true' })

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await openIntakeOrder(customerId, rows.map(row => row.value), notes)
      await qc.invalidateQueries({ queryKey: ['workorders'] })
      navigate(`/ordenes/${result.id}`)
    } catch (error) { setError(intakeError(error)) }
    finally { setBusy(false) }
  }

  return (
    <form onSubmit={register} className="space-y-4">
      <div className="space-y-2">
        {customerId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
            <p className="text-sm"><strong>Cliente</strong> · {customer.data?.name ?? (customer.isError ? 'No disponible' : 'Cargando…')}</p>
            <button type="button" className={intakeButton} disabled={busy} onClick={() => {
              setCustomerId('')
              setRows([{ key: nextKey, value: blankIntake() }])
              setNextKey(nextKey + 1)
            }}>Cambiar cliente</button>
          </div>
        ) : (
          <>
            <Field label="Buscar cliente por nombre o teléfono">
              <input className={fieldClass} value={query} onChange={e => setQuery(e.target.value)} />
            </Field>
            {customers.isError && <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista de clientes.</p>}
            <ul className="max-h-48 divide-y overflow-auto rounded-md border">
              {customers.data?.data.map(item => <li key={item.id}>
                <button type="button" className="w-full p-2 text-left text-sm hover:bg-gray-50"
                  onClick={() => setCustomerId(item.id)}>{item.name} · {item.phone}</button>
              </li>)}
            </ul>
          </>
        )}
      </div>
      {customer.data?.isActive && (
        <>
          <Field label="Notas de la orden (opcional)">
            <textarea className={fieldClass} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} />
          </Field>
          {rows.map(({ key, value }, index) => (
            <fieldset key={key} className="space-y-3 rounded-lg border p-3" disabled={busy}>
              <legend className="px-1 font-semibold">Equipo {index + 1}</legend>
              <IntakeUnitFields customerId={customerId} value={value}
                onChange={value => setRows(current => current.map(row => row.key === key ? { key, value } : row))} />
              {rows.length > 1 && <button type="button" className={intakeButton}
                onClick={() => setRows(current => current.filter(row => row.key !== key))}>Quitar equipo {index + 1}</button>}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={intakeButton} disabled={busy || rows.length >= 20} onClick={() => {
              setRows(current => [...current, { key: nextKey, value: blankIntake() }])
              setNextKey(nextKey + 1)
            }}>Agregar equipo</button>
            <button type="submit" className={primaryIntakeButton} disabled={busy}>
              {busy ? 'Registrando…' : 'Registrar ingreso'}
            </button>
          </div>
        </>
      )}
      {customer.data && !customer.data.isActive && <p role="alert" className="text-sm text-red-700">El cliente está inactivo.</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  )
}

export function IntakeAppend({ orderId, customerId }: { orderId: string; customerId: string }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [entry, setEntry] = useState(blankIntake)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className={intakeButton} onClick={() => setOpen(true)}>Recibir otro equipo</button>

  return (
    <form className="space-y-3 rounded-lg border p-3" onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      setError('')
      try {
        await appendIntakeUnit(orderId, entry)
        await qc.invalidateQueries({ queryKey: ['workorders'] })
        setEntry(blankIntake())
        setOpen(false)
      } catch (error) { setError(intakeError(error)) }
      finally { setBusy(false) }
    }}>
      <fieldset className="space-y-3" disabled={busy}>
        <legend className="font-semibold">Recepción de otro equipo</legend>
        <IntakeUnitFields customerId={customerId} value={entry} onChange={setEntry} />
        <div className="flex flex-wrap gap-2">
          <button className={primaryIntakeButton} type="submit">{busy ? 'Registrando…' : 'Registrar equipo'}</button>
          <button className={intakeButton} type="button" onClick={() => setOpen(false)}>Cancelar</button>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  )
}
