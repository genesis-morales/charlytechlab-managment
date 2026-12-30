import { useState } from 'react'
import { useWorkAuthorizations } from '../../api/authorizations'
import { intakeError } from '../../api/intakes'
import { downloadIssuedQuote, useIssuedQuote, useIssueQuote, type IssuedQuote, type Quote } from '../../api/quotes'
import { AuthorizationFields, AuthorizationHistory } from '../workorders/AuthorizationFields'
import { intakeButton, primaryIntakeButton } from '../workorders/IntakeFields'
import { fmtQuoteDate, fmtQuoteDeadline, fmtQuoteMoney } from './quote-presentation'

function VersionUnit({ quote, issued, unit, available }: {
  quote: Quote; issued: IssuedQuote; unit: IssuedQuote['units'][number]; available: boolean
}) {
  const orderId = quote.workOrderId!
  const records = useWorkAuthorizations(orderId, unit.workOrderDeviceId)
  const label = issued.snapshot.units.find(entry => entry.unitId === unit.workOrderDeviceId)?.label ?? 'Equipo de la orden'
  return <div className="space-y-2 rounded-md border p-3">
    <h4 className="text-sm font-semibold">{label} · {fmtQuoteMoney(unit.totalCRC)}</h4>
    <ul className="text-sm">
      {unit.services.map(service => <li key={service.id}>{service.description} · {fmtQuoteMoney(service.subtotal)}</li>)}
    </ul>
    {available && <AuthorizationFields orderId={orderId} unitId={unit.workOrderDeviceId}
      version={{ id: issued.id, parts: unit.services.filter(service => service.itemType === 'part') }} />}
    {records.isError && <p role="status" className="text-sm text-gray-600">No se pudo consultar el historial de autorizaciones.</p>}
    <AuthorizationHistory orderId={orderId} unitId={unit.workOrderDeviceId}
      entries={records.data?.filter(item => item.quoteVersionId === issued.id) ?? []} />
  </div>
}

export default function QuoteVersionsPanel({ quote }: { quote: Quote }) {
  const issue = useIssueQuote()
  const [choice, setChoice] = useState('')
  const [error, setError] = useState('')
  const versions = quote.versions?.filter(version => version.sealedAt) ?? []
  const versionId = versions.some(version => version.id === choice) ? choice : versions[0]?.id ?? ''
  const { data: issued, isError } = useIssuedQuote(quote.id, versionId)
  const active = versionId === versions[0]?.id && ['SENT', 'AWAITING_APPROVAL', 'APPROVED'].includes(quote.status)
  const phone = quote.customer?.phone.replace(/\D/g, '')
  const whatsApp = active && issued && phone
    ? `https://wa.me/${phone.length === 8 ? '506' + phone : phone}?text=${encodeURIComponent(
      `Hola. Te comparto la cotización ${issued.snapshot.folio} de Charly Tech Lab. Podés aceptarla hasta ${fmtQuoteDeadline(issued.acceptThrough!)}. Confirmá por escrito la versión y qué equipo(s) autorizás. Adjunto la cotización en este chat.`,
    )}` : null

  return <section className="space-y-3 border-t pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Versiones y autorizaciones</h3>
      {quote.status === 'DRAFT' && <button type="button" className={primaryIntakeButton} disabled={issue.isPending}
        onClick={() => {
          setError('')
          issue.mutate({ id: quote.id, expectedUpdatedAt: quote.updatedAt }, { onSuccess: result => setChoice(result.id) })
        }}>Emitir versión</button>}
    </div>
    {issue.isError && <p role="alert" className="text-sm text-red-700">{intakeError(issue.error)}</p>}
    {versions.length > 0 && <label className="block text-sm">Versión emitida
      <select value={versionId} onChange={e => setChoice(e.target.value)} className="ml-2 rounded border p-2">
        {versions.map(version => <option key={version.id} value={version.id}>v{version.version} · {fmtQuoteDate(version.issuedAt!)}</option>)}
      </select>
    </label>}
    {isError && <p role="alert" className="text-sm text-red-700">No se pudo cargar la versión.</p>}
    {issued && <div className="space-y-3">
      <p className="text-sm">Aceptación hasta {fmtQuoteDeadline(issued.acceptThrough!)}.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={intakeButton} onClick={async () => {
          setError('')
          try { await downloadIssuedQuote(quote.id, issued.id, `${quote.number}-v${issued.version}`) }
          catch (cause) { setError(intakeError(cause)) }
        }}>Descargar versión imprimible</button>
        {whatsApp && <a className={intakeButton} href={whatsApp} target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>}
      </div>
      {issued.units.map(unit => <VersionUnit key={unit.id} quote={quote} issued={issued} unit={unit} available={active} />)}
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>
}
