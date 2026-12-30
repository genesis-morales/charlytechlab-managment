import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  downloadIntake, finalizeIntake, functionStates, intakeError, intakeQueryKey, openIntakeRevision, photoViews,
  saveIntake, uploadIntakePhoto, useIntakeRecords, type IntakeFields, type IntakeRecord, type PhotoView, type Stage,
} from '../../api/intakes'
import type { WorkOrderDevice } from '../../api/workorders'
import { Field, fieldClass, IntakeObservations, intakeButton, primaryIntakeButton } from './IntakeFields'

const dateFormat = new Intl.DateTimeFormat('es-CR', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Costa_Rica',
})
const stageLabels = { PICKUP: 'Recogida', WORKSHOP: 'Recepción en taller' }

const fieldsFrom = (record: IntakeRecord): IntakeFields => ({
  observations: record.observations, accessories: record.accessories, problemReported: record.problemReported,
})

function ReceptionDraft({ record, refresh, orderId, unitId }: {
  record: IntakeRecord; refresh: () => Promise<void>; orderId: string; unitId: string
}) {
  const [fields, setFields] = useState(() => fieldsFrom(record))
  const [view, setView] = useState<PhotoView>('TOP')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function execute(action: () => Promise<unknown>, message: string) {
    setError('')
    setNotice('')
    setBusy(true)
    try { await action(); setNotice(message); await refresh() }
    catch (error) { setError(intakeError(error)) }
    finally { setBusy(false) }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const finalize = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'finalize'
    void execute(
      () => finalize ? finalizeIntake(orderId, unitId, record, fields) : saveIntake(orderId, unitId, record, fields),
      finalize ? 'Recepción cerrada.' : 'Cambios guardados.',
    )
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="space-y-3">
          <IntakeObservations value={fields} onChange={setFields} editEvidence={record.stage === 'WORKSHOP'} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={intakeButton}>Guardar borrador</button>
            <button type="submit" value="finalize" className={primaryIntakeButton}>
              {record.stage === 'WORKSHOP' ? 'Finalizar y generar copia' : 'Cerrar inspección de recogida'}
            </button>
          </div>
        </fieldset>
      </form>
      <form className="rounded-md border p-3" onSubmit={event => {
        event.preventDefault()
        if (!file) return
        const form = event.currentTarget
        void execute(async () => {
          await uploadIntakePhoto(orderId, unitId, record.id, view, file)
          setFile(null)
          form.reset()
        }, 'Fotografía adjunta.')
      }}>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="px-1 text-sm font-semibold">Fotografía privada</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Vista">
              <select className={fieldClass} value={view} onChange={e => setView(e.target.value as PhotoView)}>
                {Object.entries(photoViews).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </Field>
            <Field label="Archivo JPG, PNG o WebP (máximo 5 MiB)">
              <input className={fieldClass} type="file" accept="image/jpeg,image/png,image/webp"
                onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </Field>
          </div>
          <button type="submit" className={intakeButton} disabled={!file}>Adjuntar fotografía</button>
        </fieldset>
      </form>
      {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}

function NewRevision({ record, orderId, unitId, stage, refresh }: {
  record: IntakeRecord; orderId: string; unitId: string; stage: Stage; refresh: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sameStage = stage === record.stage
  const label = sameStage ? 'Crear revisión' : 'Abrir recepción en taller'
  if (!open) return <button type="button" className={intakeButton} onClick={() => setOpen(true)}>{label}</button>

  return (
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      setError('')
      try {
        const fields = fieldsFrom(record)
        await openIntakeRevision(orderId, unitId, {
          ...fields, observations: { ...fields.observations, photoOmissions: [] },
        }, stage, reason.trim() || undefined)
        setOpen(false)
        await refresh()
      } catch (error) { setError(intakeError(error)) }
      finally { setBusy(false) }
    }}>
      {sameStage && <Field label="Motivo de la corrección">
        <input className={fieldClass} maxLength={200} required value={reason} onChange={e => setReason(e.target.value)} />
      </Field>}
      {stage === 'WORKSHOP' && !sameStage && <p className="text-sm text-gray-700">Revisá en taller la condición observada durante la recogida.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={primaryIntakeButton} disabled={busy} type="submit">{label}</button>
        <button className={intakeButton} disabled={busy} type="button" onClick={() => setOpen(false)}>Cancelar</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  )
}

function ReceptionDownloads({ orderId, unitId, record }: { orderId: string; unitId: string; record: IntakeRecord }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function download(evidenceId?: string) {
    setBusy(true)
    setError('')
    try { await downloadIntake(orderId, unitId, record.id, evidenceId) }
    catch (error) { setError(intakeError(error)) }
    finally { setBusy(false) }
  }
  const photos = record.evidence.filter(item => item.evidence.state === 'AVAILABLE')
  if (!record.copyDigest && photos.length === 0) return null
  return (
    <div className="space-y-2">
      {record.copyDigest && <button className={intakeButton} disabled={busy} type="button" onClick={() => void download()}>
        Descargar copia de recepción
      </button>}
      {photos.length > 0 && (
        <div>
          <h5 className="text-sm font-semibold">Evidencias privadas</h5>
          <ul className="mt-1 flex flex-wrap gap-2">
            {photos.map(({ evidenceId, view }, index) => <li key={evidenceId}>
              <button className={intakeButton} disabled={busy} type="button" onClick={() => void download(evidenceId)}>
                {photoViews[view]} · {index + 1}
              </button>
            </li>)}
          </ul>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}

export function IntakePanel({ orderId, unit, available }: { orderId: string; unit: WorkOrderDevice; available: boolean }) {
  const qc = useQueryClient()
  const records = useIntakeRecords(orderId, unit.id, available)
  const refresh = () => qc.invalidateQueries({ queryKey: intakeQueryKey(orderId, unit.id) })
  const latest = records.data?.[0]
  const closed = unit.status === 'CLOSED' || unit.status === 'DELIVERED'
  const heading = [unit.device.deviceType, unit.device.brand, unit.device.model].filter(Boolean).join(' · ')

  return (
    <section className="space-y-3 rounded-lg border p-3 sm:p-4">
      <h4 className="font-semibold">{heading}</h4>
      {!available && <p className="text-sm">El expediente de recepción no está disponible en este entorno.</p>}
      {available && records.isLoading && <p role="status" className="text-sm">Cargando expediente…</p>}
      {records.isError && <p role="alert" className="text-sm text-red-700">{intakeError(records.error)}</p>}
      {records.data?.map(record => (
        <article key={record.id} className="space-y-3 rounded-md border p-3">
          <h5 className="text-sm font-semibold">{stageLabels[record.stage]} · Revisión {record.revision}</h5>
          <p className="text-sm text-gray-600">{dateFormat.format(new Date(record.observedAt))} · {record.finalizedAt ? 'Cerrada' : 'Borrador'}</p>
          {record.correctionReason && <p className="text-sm">Motivo de revisión · {record.correctionReason}</p>}
          {record.finalizedAt || closed ? (
            <details className="space-y-2 text-sm">
              <summary className="cursor-pointer">Consultar condición y accesorios</summary>
              <p>{record.problemReported}</p>
              <p>{record.observations.physicalCondition}</p>
              <ul>{record.observations.functions.map((fn, i) => <li key={i}>{fn.name} · {functionStates[fn.state]}{fn.detail && ` · ${fn.detail}`}</li>)}</ul>
              <ul>{record.accessories.map((item, i) => <li key={i}>{item.quantity} × {item.name} · {item.condition}</li>)}</ul>
              {record.observations.internalNotes && <p>Observaciones internas · {record.observations.internalNotes}</p>}
            </details>
          ) : (
            <ReceptionDraft key={record.updatedAt} record={record} refresh={refresh} orderId={orderId} unitId={unit.id} />
          )}
          <ReceptionDownloads orderId={orderId} unitId={unit.id} record={record} />
        </article>
      ))}
      {!closed && latest?.finalizedAt && (
        <div className="space-y-2">
          <NewRevision key={latest.id} stage={latest.stage} record={latest} orderId={orderId} unitId={unit.id} refresh={refresh} />
          {latest.stage === 'PICKUP' && <NewRevision key={`workshop-${latest.id}`} stage="WORKSHOP" record={latest}
            orderId={orderId} unitId={unit.id} refresh={refresh} />}
        </div>
      )}
    </section>
  )
}
