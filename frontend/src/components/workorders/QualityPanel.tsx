import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { operationKey } from '../../lib/operation-key'
import { intakeError } from '../../api/intakes'
import type { WorkAuthorization } from '../../api/authorizations'
import type { WorkOrderDevice } from '../../api/workorders'
import { Field, fieldClass, intakeButton, primaryIntakeButton } from './IntakeFields'

const outcomes = { PENDING: 'Pendiente', PASSED: 'Aprobada', FAILED: 'Fallida', NOT_APPLICABLE: 'No aplica' }
const stages = { INITIAL: 'Inicial', FINAL: 'Final' }
type Stage = keyof typeof stages
type Rules = { instruction: string; measurementRequired: boolean; evidenceRequired: boolean; allowNotApplicable: boolean }
type TemplateRow = { code: string; label: string; required: boolean; criteria: Rules }
interface Check {
  id: string; label: string; required: boolean; criteriaSnapshot: Rules; outcome: keyof typeof outcomes
  measurement: { value: number; unit: string } | null; notes: string | null; notApplicableReason: string | null
  evidenceId: string | null
  sources: { templateItem: { templateVersion: { serviceCode: string; version: number } } }[]
}
interface QualityRun {
  id: string; revision: number; stage: Stage; updatedAt: string; authorizationId: string
  finalizedAt: string | null; checks: Check[]
}
interface Template { id: string; serviceCode: string; stage: Stage; version: number; deviceType: string }
const blankRow = (): TemplateRow => ({
  code: '', label: '', required: true,
  criteria: { instruction: '', measurementRequired: false, evidenceRequired: false, allowNotApplicable: false },
})

function TemplateForm({ deviceType }: { deviceType: string }) {
  const qc = useQueryClient()
  const templates = useQuery({
    queryKey: ['quality-templates'], queryFn: async () => (await api.get<{ data: Template[] }>('/quality/templates')).data.data,
  })
  const [serviceCode, setCode] = useState('')
  const [stage, setStage] = useState<Stage>('INITIAL')
  const [approvalReference, setReference] = useState('')
  const [items, setItems] = useState<TemplateRow[]>([blankRow()])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  function change(index: number, row: TemplateRow) {
    setItems(current => current.map((item, key) => key === index ? row : item))
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    try {
      const { data } = await api.post<{ version: number }>('/quality/templates', { serviceCode, deviceType, stage, approvalReference, items })
      setStatus(`Plantilla v${data.version} publicada.`)
      await qc.invalidateQueries({ queryKey: ['quality-templates'] })
    } catch (cause) { setStatus(intakeError(cause)) }
    finally { setBusy(false) }
  }
  return <details className="space-y-2 rounded border p-3">
    <summary className="cursor-pointer text-sm font-semibold">Plantillas de calidad</summary>
    <ul className="text-sm">{templates.data?.filter(item => item.deviceType === deviceType.trim().toLowerCase())
      .map(item => <li key={item.id}>{item.serviceCode} · {stages[item.stage]} · v{item.version}</li>)}</ul>
    <form className="space-y-3" onSubmit={save}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Código de checklist en la cotización">
          <input className={fieldClass} value={serviceCode} onChange={e => setCode(e.target.value)} required maxLength={64} />
        </Field>
        <Field label="Etapa">
          <select className={fieldClass} value={stage} onChange={e => setStage(e.target.value as Stage)}>
            {Object.entries(stages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Referencia de aprobación de criterios">
        <input className={fieldClass} required value={approvalReference} onChange={e => setReference(e.target.value)} />
      </Field>
      {items.map((item, index) => <fieldset key={index} className="space-y-2 rounded border p-2">
        <legend className="text-xs font-semibold">Prueba {index + 1}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Código de prueba"><input className={fieldClass} required value={item.code}
            onChange={e => change(index, { ...item, code: e.target.value })} /></Field>
          <Field label="Nombre de la prueba"><input className={fieldClass} required value={item.label}
            onChange={e => change(index, { ...item, label: e.target.value })} /></Field>
        </div>
        <Field label="Criterio aprobado"><textarea className={fieldClass} required value={item.criteria.instruction}
          onChange={e => change(index, { ...item, criteria: { ...item.criteria, instruction: e.target.value } })} /></Field>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={item.required}
          onChange={e => change(index, { ...item, required: e.target.checked })} /> Obligatoria</label>
        {([{ key: 'measurementRequired', label: 'Requiere medición' }, { key: 'evidenceRequired', label: 'Requiere fotografía' },
          { key: 'allowNotApplicable', label: 'Admite no aplica con motivo' }] as const).map(({ key, label }) =>
          <label className="flex gap-2 text-sm" key={key}><input type="checkbox" checked={item.criteria[key]}
            onChange={e => change(index, { ...item, criteria: { ...item.criteria, [key]: e.target.checked } })} /> {label}</label>)}
        {items.length > 1 && <button type="button" className={intakeButton}
          onClick={() => setItems(current => current.filter((_, key) => key !== index))}>Quitar prueba</button>}
      </fieldset>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={intakeButton} disabled={items.length >= 40} onClick={() => setItems([...items, blankRow()])}>Agregar prueba</button>
        <button className={primaryIntakeButton} type="submit" disabled={busy}>Publicar versión de plantilla</button>
      </div>
      {status && <p role="status" className="text-sm">{status}</p>}
    </form>
  </details>
}

function CheckEditor({ check, path, version, frozen, refresh }: {
  check: Check; path: string; version: string; frozen: boolean; refresh: () => Promise<unknown>
}) {
  const [outcome, setOutcome] = useState(check.outcome)
  const [value, setValue] = useState(check.measurement?.value.toString() ?? '')
  const [unit, setUnit] = useState(check.measurement?.unit ?? '')
  const [notes, setNotes] = useState(check.notes ?? '')
  const [reason, setReason] = useState(check.notApplicableReason ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function action(fn: () => Promise<unknown>, invalidate = true) {
    setError('')
    setBusy(true)
    try { await fn(); if (invalidate) await refresh() }
    catch (cause) { setError(intakeError(cause)) }
    finally { setBusy(false) }
  }
  return <details className="space-y-2 rounded border p-2">
    <summary className="cursor-pointer text-sm">{check.label} · {outcomes[check.outcome]}{check.required && ' · Obligatoria'}</summary>
    <p className="text-sm">{check.criteriaSnapshot.instruction}</p>
    <p className="text-xs text-gray-600">{check.sources.map(source => {
      const template = source.templateItem.templateVersion
      return `${template.serviceCode} v${template.version}`
    }).join(' · ')}</p>
    {frozen ? <div className="space-y-1 text-sm">
      {check.measurement && <p>{check.measurement.value} {check.measurement.unit}</p>}
      {check.notApplicableReason && <p>{check.notApplicableReason}</p>}
      {check.notes && <p>{check.notes}</p>}
    </div> : <form className="space-y-2" onSubmit={event => {
      event.preventDefault()
      void action(() => api.patch(path, { expectedUpdatedAt: version, outcome, measurement: value !== '' ? { value: Number(value), unit } : undefined,
        notes: notes.trim() || undefined, notApplicableReason: reason.trim() || undefined }))
    }}>
      <Field label="Resultado"><select className={fieldClass} value={outcome} onChange={e => setOutcome(e.target.value as keyof typeof outcomes)}>
        {Object.entries(outcomes).filter(([key]) => key !== 'NOT_APPLICABLE' || check.criteriaSnapshot.allowNotApplicable)
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
      {outcome === 'NOT_APPLICABLE'
        ? <Field label="Motivo"><input className={fieldClass} required value={reason} onChange={e => setReason(e.target.value)} /></Field>
        : <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Medición"><input className={fieldClass} type="number" step="any" value={value} onChange={e => setValue(e.target.value)} /></Field>
          <Field label="Unidad de medida"><input className={fieldClass} required={value !== ''} value={unit} onChange={e => setUnit(e.target.value)} /></Field>
        </div>}
      <Field label="Observaciones"><textarea className={fieldClass} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      <button type="submit" className={intakeButton} disabled={busy}>Guardar resultado</button>
    </form>}
    {check.evidenceId ? <button type="button" className={intakeButton} disabled={busy} onClick={() => void action(async () => {
      const { data } = await api.get<Blob>(`${path}/evidence`, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `evidencia-calidad.${data.type.split('/')[1] ?? 'img'}`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, false)}>Descargar evidencia privada</button> : !frozen && <Field label="Adjuntar evidencia privada">
      <input className={fieldClass} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => {
        const file = e.target.files?.[0]
        if (!file) return
        void action(async () => {
          const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
          const signature = Array.from(new Uint8Array(hash)).join(',')
          const form = new FormData()
          form.append('file', file)
          await api.post(`${path}/evidence`, form, { headers: { 'Idempotency-Key': operationKey(`${path}:${signature}`) } })
        })
      }} />
      {check.criteriaSnapshot.evidenceRequired && <span className="text-xs">La plantilla exige fotografía para esta prueba.</span>}
    </Field>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </details>
}

export default function QualityPanel({ orderId, unit, authorizations, readOnly = false }: {
  orderId: string; unit: WorkOrderDevice; authorizations: WorkAuthorization[]; readOnly?: boolean
}) {
  const qc = useQueryClient()
  const queryKey = ['quality-runs', orderId, unit.id]
  const path = `/workorders/${orderId}/devices/${unit.id}/quality-runs`
  const runs = useQuery({ queryKey, queryFn: async () => (await api.get<{ data: QualityRun[] }>(path)).data.data })
  const [authorizationId, setAuthorization] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const stage: Stage = ['QUALITY_CHECK', 'READY_FOR_DELIVERY'].includes(unit.status) ? 'FINAL' : 'INITIAL'
  const allowed = authorizations.filter(item => item.current && item.kind === 'INTERVENTION')
  const selected = allowed.some(item => item.id === authorizationId) ? authorizationId : allowed.length === 1 ? allowed[0].id : ''
  const refresh = () => qc.invalidateQueries({ queryKey })
  async function submit(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await action(); await refresh(); await qc.invalidateQueries({ queryKey: ['workorders', orderId] }) }
    catch (cause) { setError(intakeError(cause)) }
    finally { setBusy(false) }
  }
  return <details className="space-y-3 rounded-lg border p-3">
    <summary className="cursor-pointer font-semibold">Control de calidad</summary>
    {!readOnly && <TemplateForm deviceType={unit.device.deviceType} />}
    {!readOnly && allowed.length > 0 && unit.status !== 'REPAIRING' && <div className="space-y-2">
      <Field label="Autorización de la intervención">
        <select className={fieldClass} value={selected} onChange={e => setAuthorization(e.target.value)}>
          <option value="">Seleccioná la autorización</option>
          {allowed.map(item => <option key={item.id} value={item.id}>
            {item.scopeSnapshot.lines?.map(line => line.description).join(', ')}
          </option>)}
        </select>
      </Field>
      <button type="button" className={primaryIntakeButton} disabled={!selected || busy}
        onClick={() => void submit(() => api.post(path, { authorizationId: selected, stage }))}>
        Abrir control {stages[stage].toLowerCase()}
      </button>
    </div>}
    {runs.isError && <p role="alert" className="text-sm text-red-700">No se pudo cargar el historial de calidad.</p>}
    {runs.data?.map(run => {
      const frozen = readOnly || Boolean(run.finalizedAt) || !allowed.some(item => item.id === run.authorizationId)
      return <details key={run.id} className="space-y-2 rounded border p-2" open={!run.finalizedAt || undefined}>
        <summary className="cursor-pointer text-sm font-medium">Control {stages[run.stage].toLowerCase()} · revisión {run.revision}
          {' · '}{run.finalizedAt ? 'Cerrado' : frozen ? 'Alcance anterior' : 'En curso'}</summary>
        {run.checks.map(check => <CheckEditor key={`${check.id}-${check.outcome}-${JSON.stringify(check.measurement)}-${check.notes}-${check.notApplicableReason}`}
          check={check} path={`${path}/${run.id}/checks/${check.id}`} version={run.updatedAt} frozen={frozen} refresh={refresh} />)}
        {!frozen && <button type="button" className={intakeButton} disabled={busy}
          onClick={() => void submit(() => api.post(`${path}/${run.id}/finalize`, { expectedUpdatedAt: run.updatedAt }))}>
          Cerrar ejecución
        </button>}
      </details>
    })}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </details>
}
