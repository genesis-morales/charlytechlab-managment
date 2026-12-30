import { useState, type FormEvent } from 'react'
import {
  authorizationLabels, writtenChannels, useSaveAuthorization, useRevokeAuthorization,
  type AuthorizationScope, type WorkAuthorization, type WrittenChannel,
} from '../../api/authorizations'
import { intakeError } from '../../api/intakes'
import { fmtQuoteDate, fmtQuoteMoney } from '../quotes/quote-presentation'
import { Field, fieldClass, intakeButton, primaryIntakeButton } from './IntakeFields'

type ScopedVersion = {
  id: string
  parts: { id: string; description: string; subtotal: string }[]
}

export function AuthorizationFields({ orderId, unitId, version }: { orderId: string; unitId: string; version?: ScopedVersion }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'INTERVENTION' | 'PURCHASE'>('INTERVENTION')
  const [part, setPart] = useState('')
  const [description, setDescription] = useState('')
  const [fee, setFee] = useState('0')
  const [channel, setChannel] = useState<WrittenChannel>('WHATSAPP')
  const [when, setWhen] = useState('')
  const [acceptedByRef, setAcceptedBy] = useState('')
  const [evidenceReference, setReference] = useState('')
  const [writtenText, setWritten] = useState('')
  const save = useSaveAuthorization(orderId, unitId)
  const label = version ? 'Registrar autorización escrita' : 'Autorizar diagnóstico'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const scope: AuthorizationScope = !version ? { kind: 'DIAGNOSIS', description, feeCRC: Number(fee) }
      : kind === 'PURCHASE' ? { kind, quoteVersionId: version.id, purchaseServiceId: part }
      : { kind, quoteVersionId: version.id }
    try {
      await save.mutateAsync({
        ...scope, acceptedAt: new Date(when + (when.length === 16 ? ':00-06:00' : '-06:00')).toISOString(),
        channel, acceptedByRef, evidenceReference, writtenText,
      })
      setOpen(false)
      setWritten('')
      setReference('')
    } catch { /* Mutation exposes the error beside the form. */ }
  }

  if (!open) return <button type="button" className={intakeButton} onClick={() => { save.reset(); setOpen(true) }}>{label}</button>
  return <form className="mt-2 space-y-3 rounded-md border p-3" onSubmit={submit}>
    <fieldset disabled={save.isPending} className="space-y-3">
      <legend className="text-sm font-semibold">{label}</legend>
      {!version && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Alcance del diagnóstico"><input className={fieldClass} required maxLength={500} value={description}
          onChange={e => setDescription(e.target.value)} /></Field>
        <Field label="Costo autorizado en colones"><input className={fieldClass} type="number" min={0} step=".01" required value={fee}
          onChange={e => setFee(e.target.value)} /></Field>
      </div>}
      {version && version.parts.length > 0 && <Field label="Alcance autorizado">
        <select className={fieldClass} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
          <option value="INTERVENTION">Intervención completa de este equipo</option>
          <option value="PURCHASE">Compra específica de repuesto</option>
        </select>
      </Field>}
      {version && kind === 'PURCHASE' && <Field label="Renglón del repuesto">
        <select className={fieldClass} required value={part} onChange={e => setPart(e.target.value)}>
          <option value="">Seleccioná el repuesto autorizado</option>
          {version.parts.map(item => <option key={item.id} value={item.id}>{item.description} · {fmtQuoteMoney(item.subtotal)}</option>)}
        </select>
      </Field>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Canal del respaldo"><select className={fieldClass} value={channel} onChange={e => setChannel(e.target.value as WrittenChannel)}>
          {Object.entries(writtenChannels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></Field>
        <Field label="Fecha y hora de aceptación en Costa Rica"><input className={fieldClass} required type="datetime-local" step={1}
          value={when} onChange={e => setWhen(e.target.value)} /></Field>
        <Field label="Quién autorizó"><input className={fieldClass} required maxLength={200} value={acceptedByRef}
          onChange={e => setAcceptedBy(e.target.value)} /></Field>
        <Field label="Referencia del mensaje o firma"><input className={fieldClass} required maxLength={300} value={evidenceReference}
          onChange={e => setReference(e.target.value)} /></Field>
      </div>
      <Field label="Texto exacto donde consta la aceptación">
        <textarea className={fieldClass} required minLength={3} maxLength={6000} value={writtenText}
          onChange={e => setWritten(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryIntakeButton}>Guardar autorización</button>
        <button type="button" className={intakeButton} onClick={() => setOpen(false)}>Cancelar</button>
      </div>
    </fieldset>
    {save.isError && <p role="alert" className="text-sm text-red-700">{intakeError(save.error)}</p>}
  </form>
}

export function AuthorizationHistory({ orderId, unitId, entries }: { orderId: string; unitId: string; entries: WorkAuthorization[] }) {
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState('')
  const revoke = useRevokeAuthorization(orderId, unitId)
  if (!entries.length) return null
  return <div className="space-y-2">
    <h4 className="text-sm font-semibold">Autorizaciones del equipo</h4>
    {entries.map(entry => <details key={entry.id} className="space-y-2 rounded border p-2 text-sm">
      <summary className="cursor-pointer">
        {authorizationLabels[entry.kind]} · {entry.revocation ? 'Revocada' : entry.current ? 'Registrada' : 'Versión anterior'}
      </summary>
      <p>{fmtQuoteDate(entry.acceptedAt)} · {writtenChannels[entry.channel]} · {entry.acceptedByRef}</p>
      {entry.scopeSnapshot.description && <p>{entry.scopeSnapshot.description} · {fmtQuoteMoney(entry.scopeSnapshot.feeCRC ?? 0)}</p>}
      {entry.scopeSnapshot.lines && <ul>{entry.scopeSnapshot.lines.map((line, i) => <li key={i}>{line.description}</li>)}</ul>}
      <p className="break-words">{entry.evidenceReference}</p>
      <p className="whitespace-pre-wrap break-words">{entry.writtenText}</p>
      {entry.revocation && <p>Motivo de revocación · {entry.revocation.reason}</p>}
      {!entry.revocation && target !== entry.id &&
        <button type="button" className={intakeButton} onClick={() => { setTarget(entry.id); setReason(''); revoke.reset() }}>Revocar</button>}
      {target === entry.id && <form className="space-y-2" onSubmit={async event => {
        event.preventDefault()
        try { await revoke.mutateAsync({ authorizationId: entry.id, reason }); setTarget('') }
        catch { /* Mutation exposes the error beside the form. */ }
      }}>
        <Field label="Motivo de revocación"><input className={fieldClass} required maxLength={500}
          value={reason} onChange={e => setReason(e.target.value)} /></Field>
        <button type="submit" className={intakeButton} disabled={revoke.isPending}>Confirmar revocación</button>
        {revoke.isError && <p role="alert" className="text-sm text-red-700">{intakeError(revoke.error)}</p>}
      </form>}
    </details>)}
  </div>
}
