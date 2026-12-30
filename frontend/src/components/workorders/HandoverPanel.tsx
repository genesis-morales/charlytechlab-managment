import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { operationKey } from '../../lib/operation-key'
import { intakeError } from '../../api/intakes'
import type { WorkOrderDevice } from '../../api/workorders'
import type { WorkAuthorization } from '../../api/authorizations'
import CertificatePanel from '../warranties/CertificatePanel'
import { fmtQuoteMoney } from '../quotes/quote-presentation'
import { Field, fieldClass, intakeButton, primaryIntakeButton } from './IntakeFields'

interface Closure {
  id: string
  kind: 'REPAIRED' | 'RETURNED'
  handedOverAt: string
  coverageReviewRequired: boolean
  hasDocument: boolean
  photoId?: string | null
  evidenceChannel: string
  evidenceReference: string
  evidenceText: string
  totalAtClose: string | null
  paidAtClose: string | null
  certificates: { id: string }[]
}
type Status = { closed: Closure } | {
  closed: null; status: WorkOrderDevice['status']; authorizationId: string | null
  services: { id: string; description: string; warrantyPolicy: string | null }[]
}
const fmt = new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Costa_Rica' })
const crInstant = (value: string) => new Date(value + '-06:00').toISOString()

async function download(path: string, name: string) {
  const { data } = await api.get<Blob>(path, { responseType: 'blob' })
  const url = URL.createObjectURL(data)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function CloseForm({ data, path, onSuccess, authorizations }: {
  data: Extract<Status, { closed: null }>; path: string; onSuccess: () => Promise<void>; authorizations: WorkAuthorization[]
}) {
  const [kind, setKind] = useState<'REPAIRED' | 'RETURNED'>(data.status === 'READY_FOR_DELIVERY' ? 'REPAIRED' : 'RETURNED')
  const current = authorizations.filter(item => item.current && item.kind === 'INTERVENTION')
  const [authorizationId, setAuthorizationId] = useState(current.length === 1 ? current[0].id : '')
  const [recipient, setRecipient] = useState('')
  const [condition, setCondition] = useState('')
  const [accessories, setAccessories] = useState('')
  const [reason, setReason] = useState('')
  const [channel, setChannel] = useState('SIGNED')
  const [reference, setReference] = useState('')
  const [text, setText] = useState('')
  const [photoId, setPhotoId] = useState<string>()
  const [works, setWorks] = useState<Record<string, string>>({})
  const [performedAt, setPerformedAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handle(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (failure) { setError(intakeError(failure)) }
    finally { setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void handle(async () => {
      await api.post(path, { kind, authorizationId: data.authorizationId ?? (authorizationId || undefined),
        recipient, condition, accessories: accessories.split('\n').map(item => item.trim()).filter(Boolean),
        returnReason: kind === 'RETURNED' ? reason : undefined, evidence: { channel, reference, text, photoId },
        performed: data.services.filter(item => kind === 'REPAIRED' || Boolean(works[item.id]?.trim())).map(item => ({
          serviceId: item.id, performedAt: crInstant(performedAt), summary: works[item.id],
        })),
      })
      await onSuccess()
    })
  }
  return <form className="space-y-3" onSubmit={save}>
    <fieldset disabled={busy} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Tipo de cierre">
          <select className={fieldClass} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
            {data.status === 'READY_FOR_DELIVERY' && <option value="REPAIRED">Entrega reparada</option>}
            <option value="RETURNED">Devolución sin declarar reparación completa</option>
          </select>
        </Field>
        <Field label="Receptor"><input className={fieldClass} required maxLength={180} value={recipient} onChange={e => setRecipient(e.target.value)} /></Field>
      </div>
      {kind === 'RETURNED' && <Field label="Motivo de la devolución">
        <textarea className={fieldClass} required minLength={3} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} />
      </Field>}
      {!data.authorizationId && current.length > 0 && <Field label="Alcance autorizado asociado al saldo">
        <select className={fieldClass} value={authorizationId} onChange={e => setAuthorizationId(e.target.value)}>
          <option value="">Seleccionar si corresponde</option>
          {current.map(item => <option key={item.id} value={item.id}>{item.scopeSnapshot.lines?.map(line => line.description).join(', ')}</option>)}
        </select>
      </Field>}
      <Field label="Condición de salida"><textarea className={fieldClass} required minLength={3} maxLength={2000}
        value={condition} onChange={e => setCondition(e.target.value)} /></Field>
      <Field label="Accesorios devueltos, uno por línea"><textarea className={fieldClass} value={accessories}
        onChange={e => setAccessories(e.target.value)} /></Field>
      {data.services.length > 0 && <div className="space-y-2 rounded border p-2">
        <p className="text-sm font-semibold">Servicios realizados</p>
        {kind === 'RETURNED' && <p className="text-sm">Completá solo los servicios efectuados.</p>}
        {data.services.map(item => <Field key={item.id} label={item.description}>
          <input className={fieldClass} required={kind === 'REPAIRED'} minLength={3} maxLength={2000}
            placeholder="Trabajo realizado" value={works[item.id] ?? ''} onChange={e => setWorks({ ...works, [item.id]: e.target.value })} />
        </Field>)}
        <Field label="Fecha y hora de finalización en Costa Rica">
          <input className={fieldClass} required={kind === 'REPAIRED' || Object.values(works).some(value => Boolean(value.trim()))}
            type="datetime-local" step={1} value={performedAt} onChange={e => setPerformedAt(e.target.value)} />
        </Field>
      </div>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Canal del respaldo"><select className={fieldClass} value={channel} onChange={e => setChannel(e.target.value)}>
          <option value="SIGNED">Firma</option><option value="WHATSAPP">WhatsApp</option><option value="EMAIL">Correo</option>
        </select></Field>
        <Field label="Referencia del respaldo"><input className={fieldClass} required maxLength={180} value={reference}
          onChange={e => setReference(e.target.value)} /></Field>
      </div>
      <Field label="Constancia escrita de la salida"><textarea className={fieldClass} required minLength={3} maxLength={2000}
        value={text} onChange={e => setText(e.target.value)} /></Field>
      <Field label="Fotografía privada del cierre (opcional)">
        <input className={fieldClass} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          const file = event.target.files?.[0]
          if (!file) return
          setPhotoId(undefined)
          void handle(async () => {
            const content = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
            const signature = Array.from(new Uint8Array(content)).join(',')
            const payload = new FormData()
            payload.append('file', file)
            const { data } = await api.post<{ id: string }>(`${path}/photo`, payload, {
              headers: { 'Idempotency-Key': operationKey(`${path}:${signature}`) },
            })
            setPhotoId(data.id)
          })
        }} />
      </Field>
      {photoId && <p role="status" className="text-sm">Fotografía adjunta.</p>}
      <button type="submit" className={primaryIntakeButton}>Registrar y sellar cierre</button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>
}

export default function HandoverPanel({ orderId, unit, authorizations }: {
  orderId: string; unit: WorkOrderDevice; authorizations: WorkAuthorization[]
}) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const path = `/workorders/${orderId}/devices/${unit.id}/handover`
  const queryKey = ['handover', orderId, unit.id]
  const status = useQuery({ queryKey, enabled: open, retry: false, queryFn: async () => (await api.get<Status>(path)).data })
  const closed = status.data?.closed
  async function retrieve(resource: string, filename: string) {
    setError('')
    try { await download(`${path}/${resource}`, filename) }
    catch (failure) { setError(intakeError(failure)) }
  }
  return <details className="space-y-3 rounded-lg border p-3" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Entrega o devolución</summary>
    {open && status.isPending && <p role="status">Consultando la custodia…</p>}
    {status.isError && <p role="alert" className="text-sm">{intakeError(status.error)}</p>}
    {closed ? <div className="space-y-3">
      <p className="text-sm">{closed.kind === 'REPAIRED' ? 'Entregado' : 'Devuelto'} · {fmt.format(new Date(closed.handedOverAt))}</p>
      {closed.totalAtClose !== null && <p className="text-sm">Al cierre · obligación {fmtQuoteMoney(closed.totalAtClose)}
        {' · '}acreditado {fmtQuoteMoney(closed.paidAtClose ?? 0)}</p>}
      {closed.coverageReviewRequired && <p className="text-sm text-amber-800">La cobertura del trabajo parcial requiere revisión.</p>}
      <div className="flex flex-wrap gap-2">
        {closed.hasDocument && <button className={intakeButton} type="button" onClick={() => void retrieve('document', 'devolucion.html')}>Descargar constancia imprimible</button>}
        {closed.photoId && <button className={intakeButton} type="button" onClick={() => void retrieve('photo', 'foto-cierre')}>Descargar fotografía privada</button>}
      </div>
      <details className="text-sm"><summary className="cursor-pointer">Respaldo privado del cierre</summary>
        <p>{closed.evidenceChannel} · {closed.evidenceReference}</p><p className="whitespace-pre-wrap">{closed.evidenceText}</p>
      </details>
      {closed.certificates.length > 0 && <CertificatePanel kind="repair" sourceId={unit.id} />}
    </div> : status.data && status.data.closed === null && <CloseForm data={status.data} path={path} authorizations={authorizations}
      onSuccess={async () => { await Promise.all([qc.invalidateQueries({ queryKey }), qc.invalidateQueries({ queryKey: ['workorders', orderId] })]) }} />}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </details>
}
