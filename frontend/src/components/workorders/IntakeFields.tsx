import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  functionStates, photoViews, requiredPhotoViews, useIntakeDevices, type IntakeEntry, type IntakeFields,
} from '../../api/intakes'
import { STATUS_LABELS } from '../../api/workorders'

export const fieldClass = 'mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm'
export const intakeButton = 'rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50'
export const primaryIntakeButton = 'rounded-md bg-purple-700 px-4 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-gray-800">{label}{children}</label>
}

export const blankIntake = (): IntakeEntry => ({
  stage: 'WORKSHOP',
  device: { newDevice: { deviceType: '', brand: '', model: '' } },
  records: {
    problemReported: '',
    observations: {
      physicalCondition: '', functions: [{ name: 'Estado funcional general', state: 'NOT_CHECKED' }], photoOmissions: [],
    },
    accessories: [],
  },
})

export function IntakeObservations({ value, onChange, editEvidence = false }: {
  value: IntakeFields; onChange: (value: IntakeFields) => void; editEvidence?: boolean
}) {
  const { observations, accessories } = value
  const update = (data: Partial<typeof observations>) => onChange({ ...value, observations: { ...observations, ...data } })

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Problema reportado">
          <textarea className={fieldClass} maxLength={2000} required value={value.problemReported}
            onChange={e => onChange({ ...value, problemReported: e.target.value })} />
        </Field>
        <Field label="Condición física inicial">
          <textarea className={fieldClass} maxLength={200} required value={observations.physicalCondition}
            onChange={e => update({ physicalCondition: e.target.value })} />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Estado funcional inicial</legend>
        {observations.functions.map((row, index) => {
          const change = (data: Partial<typeof row>) => update({
            functions: observations.functions.map((item, i) => i === index ? { ...item, ...data } : item),
          })
          return (
            <div key={index} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-2">
              <Field label="Función">
                <input className={fieldClass} required maxLength={200} value={row.name} onChange={e => change({ name: e.target.value })} />
              </Field>
              <Field label="Estado">
                <select className={fieldClass} value={row.state} onChange={e => change({ state: e.target.value as typeof row.state })}>
                  {Object.entries(functionStates).map(([state, label]) => <option key={state} value={state}>{label}</option>)}
                </select>
              </Field>
              {(row.state === 'NOT_APPLICABLE' || row.state === 'DEFECTIVE' || row.detail) && (
                <Field label={row.state === 'NOT_APPLICABLE' ? 'Motivo' : 'Detalle'}>
                  <input className={fieldClass} value={row.detail ?? ''} maxLength={2000}
                    required={row.state === 'NOT_APPLICABLE'} onChange={e => change({ detail: e.target.value })} />
                </Field>
              )}
              {observations.functions.length > 1 && <button type="button" className={intakeButton}
                onClick={() => update({ functions: observations.functions.filter((_, i) => i !== index) })}>Quitar función {index + 1}</button>}
            </div>
          )
        })}
        <button type="button" className={intakeButton} disabled={observations.functions.length >= 30}
          onClick={() => update({ functions: [...observations.functions, { name: '', state: 'NOT_CHECKED' }] })}>Agregar función</button>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Accesorios recibidos</legend>
        {accessories.length === 0 && <p className="text-sm text-gray-600">Ninguno registrado.</p>}
        {accessories.map((row, index) => {
          const change = (data: Partial<typeof row>) => onChange({
            ...value, accessories: accessories.map((item, i) => i === index ? { ...item, ...data } : item),
          })
          return (
            <div key={index} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-2">
              <Field label="Accesorio">
                <input className={fieldClass} required maxLength={200} value={row.name} onChange={e => change({ name: e.target.value })} />
              </Field>
              <Field label="Cantidad">
                <input className={fieldClass} required type="number" min={1} max={100} value={row.quantity || ''}
                  onChange={e => change({ quantity: Number(e.target.value) })} />
              </Field>
              <Field label="Condición">
                <input className={fieldClass} required maxLength={200} value={row.condition} onChange={e => change({ condition: e.target.value })} />
              </Field>
              <button type="button" className={intakeButton}
                onClick={() => onChange({ ...value, accessories: accessories.filter((_, i) => i !== index) })}>Quitar accesorio {index + 1}</button>
            </div>
          )
        })}
        <button type="button" className={intakeButton} disabled={accessories.length >= 30}
          onClick={() => onChange({ ...value, accessories: [...accessories, { name: '', quantity: 1, condition: '' }] })}>Agregar accesorio</button>
      </fieldset>
      <Field label="Observaciones internas (opcional)">
        <textarea className={fieldClass} maxLength={2000} value={observations.internalNotes ?? ''}
          onChange={e => update({ internalNotes: e.target.value })} />
      </Field>
      {editEvidence && (
        <details className="space-y-2 rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Justificar vistas sin fotografía</summary>
          <div className="grid gap-2 sm:grid-cols-2">
            {requiredPhotoViews.map(view => (
              <Field key={view} label={photoViews[view]}>
                <input className={fieldClass} maxLength={200}
                  value={observations.photoOmissions.find(item => item.view === view)?.reason ?? ''}
                  onChange={e => {
                    const omissions = observations.photoOmissions.filter(item => item.view !== view)
                    update({ photoOmissions: e.target.value ? [...omissions, { view, reason: e.target.value }] : omissions })
                  }} />
              </Field>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

export function IntakeUnitFields({ customerId, value, onChange }: {
  customerId: string; value: IntakeEntry; onChange: (entry: IntakeEntry) => void
}) {
  const [existing, setExisting] = useState('existingDeviceId' in value.device)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const devices = useIntakeDevices(customerId, search, existing, page)
  const existingId = 'existingDeviceId' in value.device ? value.device.existingDeviceId : ''
  const selected = devices.data?.data.find(device => device.id === existingId)
  const newDevice = 'newDevice' in value.device ? value.device.newDevice : null
  const updateDevice = (data: Partial<NonNullable<typeof newDevice>>) => {
    if (newDevice) onChange({ ...value, device: { newDevice: { ...newDevice, ...data } } })
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ficha del equipo">
          <select className={fieldClass} value={existing ? 'existing' : 'new'} onChange={e => {
            setExisting(e.target.value === 'existing')
            onChange({ ...value, device: e.target.value === 'existing' ? { existingDeviceId: '' } : blankIntake().device })
          }}>
            <option value="new">Crear ficha</option>
            <option value="existing">Reutilizar ficha existente</option>
          </select>
        </Field>
        <Field label="Momento de recepción">
          <select className={fieldClass} value={value.stage} onChange={e => onChange({ ...value, stage: e.target.value as IntakeEntry['stage'] })}>
            <option value="WORKSHOP">Recepción en taller</option>
            <option value="PICKUP">Recogida</option>
          </select>
        </Field>
      </div>
      {existing && (
        <div className="space-y-2">
          <Field label="Buscar ficha por marca, modelo o serie">
            <input className={fieldClass} maxLength={200} value={search} onChange={e => {
              setSearch(e.target.value)
              setPage(1)
              onChange({ ...value, device: { existingDeviceId: '' } })
            }} />
          </Field>
          <Field label="Equipo del cliente">
            <select className={fieldClass} required value={existingId}
              onChange={e => onChange({ ...value, device: { existingDeviceId: e.target.value } })}>
              <option value="">Seleccioná un equipo</option>
              {devices.data?.data.map(device => <option key={device.id} value={device.id}>
                {[device.deviceType, device.brand, device.model, device.serialNumber].filter(Boolean).join(' · ')}
              </option>)}
            </select>
          </Field>
          {devices.isFetching && <p role="status" className="text-sm">Buscando fichas…</p>}
          {devices.isError && <p role="alert" className="text-sm text-red-700">No se pudieron cargar las fichas.</p>}
          {devices.data?.data.length === 0 && <p className="text-sm">No hay fichas para esta búsqueda.</p>}
          {(devices.data?.meta.pages ?? 0) > 1 && (
            <div className="flex flex-wrap gap-2">
              {[{ label: 'Anterior', next: page - 1 }, { label: 'Siguiente', next: page + 1 }].map(({ label, next }) =>
                <button key={label} type="button" className={intakeButton} disabled={next < 1 || next > (devices.data?.meta.pages ?? 0)}
                  onClick={() => { setPage(next); onChange({ ...value, device: { existingDeviceId: '' } }) }}>{label}</button>)}
            </div>
          )}
          {selected && selected.workOrderDevices.length > 0 && (
            <details className="rounded-md border p-2 text-sm">
              <summary className="cursor-pointer">Visitas recientes del equipo</summary>
              <ul className="mt-2 space-y-1">
                {selected.workOrderDevices.map(item => <li key={item.workOrder.id}>
                  <Link className="text-purple-700 underline" to={`/ordenes/${item.workOrder.id}`}>{item.workOrder.number}</Link>
                  {' · '}{STATUS_LABELS[item.status]}
                </li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      {newDevice && (
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ['deviceType', 'Tipo de equipo'], ['brand', 'Marca'], ['model', 'Modelo'], ['serialNumber', 'Serie (si figura en el equipo)'],
          ] as const).map(([key, label]) => (
            <Field key={key} label={label}>
              <input className={fieldClass} maxLength={200} required={key !== 'serialNumber'} value={newDevice[key] ?? ''}
                onChange={e => updateDevice({ [key]: key === 'serialNumber' && !e.target.value ? undefined : e.target.value })} />
            </Field>
          ))}
        </div>
      )}
      <IntakeObservations value={value.records} onChange={records => onChange({ ...value, records })} />
    </div>
  )
}
