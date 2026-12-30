import { useState } from 'react'
import { Link } from 'react-router-dom'
import { crc, deliveryDays, warranties, type Adjustment, type CommercialDraft, type CommercialLine, type CommercialSummary,
  type Offering, type Selection } from '../../api/commercial'

const control = 'block w-full min-w-0 rounded border border-violet-200 px-3 py-2 text-sm'
const button = 'rounded-md border border-violet-200 px-3 py-2 text-sm font-medium text-violet-800 hover:bg-violet-50 disabled:opacity-50'
type Unit = { id: string; name: string }
const modes: Record<Adjustment['kind'], string> = {
  PRICE: 'Precio negociado', PERCENT: 'Descuento porcentual', AMOUNT: 'Descuento por monto fijo', COURTESY: 'Cortesía', INCIDENT: 'Ajuste por incidente', PROMOTION: 'Promoción puntual',
}

function AdjustmentFields({ selection, onChange }: { selection: Selection; onChange(item: Selection): void }) {
  const [kind, setKind] = useState<Adjustment['kind']>(selection.adjust?.kind ?? 'PRICE')
  const [value, setValue] = useState(selection.adjust ? String(selection.adjust.value) : '')
  const [reason, setReason] = useState(selection.adjust?.reason ?? '')
  const [terms, setTerms] = useState(selection.warrantyConditions ?? '')
  const [termsReason, setTermsReason] = useState(selection.warrantyReason ?? '')
  return <details className="mt-2 space-y-2 text-sm"><summary className="cursor-pointer text-violet-800">Precio y garantía particulares</summary>
    <div className="grid gap-2 sm:grid-cols-2">
      <label>Tipo de ajuste<select className={control} value={kind} onChange={e => setKind(e.target.value as Adjustment['kind'])}>
        {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      {kind !== 'COURTESY' && <label>{kind === 'PERCENT' ? 'Porcentaje de descuento' : 'Monto en colones'}
        <input className={control} type="number" min="0" max={kind === 'PERCENT' ? 100 : undefined} step="0.01" value={value} onChange={e => setValue(e.target.value)} /></label>}
      <label className="sm:col-span-2">Motivo del ajuste<input className={control} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={reason.trim().length < 5 || (kind !== 'COURTESY' && (!value || Number(value) < 0 || (kind === 'PERCENT' && Number(value) > 100)))}
      onClick={() => onChange({ ...selection, adjust: { kind, value: kind === 'COURTESY' ? 0 : Number(value), reason } })}>Aplicar ajuste</button>
      {selection.adjust && <button type="button" className={button} onClick={() => onChange({ ...selection, adjust: undefined })}>Quitar ajuste</button>}</div>
    {selection.adjust && <p>Aplicado · {modes[selection.adjust.kind]} · {selection.adjust.reason}</p>}
    <label className="block">Condiciones particulares de garantía<textarea className={control} value={terms} maxLength={2000} onChange={e => setTerms(e.target.value)} /></label>
    <label className="block">Motivo de la condición particular<input className={control} value={termsReason} maxLength={500} onChange={e => setTermsReason(e.target.value)} /></label>
    <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!terms.trim() || termsReason.trim().length < 5}
      onClick={() => onChange({ ...selection, warrantyConditions: terms, warrantyReason: termsReason })}>Agregar condición</button>
      {selection.warrantyConditions && <button type="button" className={button}
        onClick={() => onChange({ ...selection, warrantyConditions: undefined, warrantyReason: undefined })}>Quitar condición</button>}</div>
    {selection.warrantyConditions && <p>Condición agregada · {selection.warrantyConditions}</p>}
  </details>
}

function DiscountFields({ unit, entry, draft, onChange }: { unit?: Unit; entry: CommercialSummary['units'][number]; draft: CommercialDraft; onChange(draft: CommercialDraft): void }) {
  const saved = draft.discounts.find(row => row.unitId === entry.unitId)
  const [rate, setRate] = useState(String(saved?.percent ?? entry.referencePercent))
  const [reason, setReason] = useState(saved?.reason ?? '')
  const remaining = draft.discounts.filter(row => row.unitId !== entry.unitId)
  return <div className="space-y-2 rounded-md border border-violet-100 p-3 text-sm">
    <p className="font-medium">{unit?.name ?? 'Equipo'} · {entry.count} elegibles</p>
    <p>Referencia {entry.referencePercent}% ({crc(entry.referenceSaving)}) · aplicado {entry.appliedPercent}% ({crc(entry.appliedSaving)})</p>
    <details className="space-y-2"><summary className="cursor-pointer text-violet-800">Decisión de descuento</summary>
      <p>Si el margen queda sin validar o por debajo del 20%, el descuento aplicado requiere una decisión justificada.</p>
      <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
        <label>Porcentaje<input className={control} type="number" min="0" max={entry.referencePercent} step="0.01" value={rate} onChange={e => setRate(e.target.value)} /></label>
        <label>Motivo<input className={control} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
      </div>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!rate || Number(rate) < 0 || Number(rate) > entry.referencePercent || reason.trim().length < 5}
        onClick={() => onChange({ ...draft, discounts: [...remaining, { unitId: entry.unitId, percent: Number(rate), reason }] })}>Confirmar descuento</button>
        {saved && <button className={button} type="button" onClick={() => onChange({ ...draft, discounts: remaining })}>Restablecer cálculo automático</button>}</div>
    </details>
  </div>
}

const choose = (offer: Offering, unitId?: string): Selection => ({ revisionId: offer.revisionId, unitId,
  ...(offer.kind === 'PACKAGE' && { memberRevisionIds: offer.members.map(member => member.revisionId) }) })

export function CommercialQuoteFields({ catalog, draft, onChange, units, fromOrder, orderId, lines, storedLines, summary, loading, error }: {
  catalog: Offering[]; draft: CommercialDraft; onChange(draft: CommercialDraft): void; units: Unit[]; fromOrder: boolean; orderId?: string
  lines: CommercialLine[]; storedLines: { description: string; commercial?: Partial<CommercialLine['commercial']> | null }[]
  summary?: CommercialSummary; loading: boolean; error?: string
}) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [unit, setUnit] = useState('')
  const [minDays, setMinDays] = useState(draft.term ? String(draft.term.minDays) : '')
  const [maxDays, setMaxDays] = useState(draft.term ? String(draft.term.maxDays) : '')
  const [termReason, setTermReason] = useState(draft.term?.reason ?? '')
  const options = catalog.filter(row => row.available && row.name.toLocaleLowerCase('es-CR').includes(search.trim().toLocaleLowerCase('es-CR')))
  const chosen = options.find(row => row.id === selected)
  const selectedUnit = units.length === 1 ? units[0].id : unit
  function modify(index: number, selection?: Selection) {
    const next = draft.selections.flatMap((row, i) => i === index ? selection ? [selection] : [] : [row])
    onChange({ ...draft, selections: next,
      discounts: draft.discounts.filter(row => next.some(item => item.unitId === row.unitId)) })
  }
  return <section aria-labelledby="quote-catalog-title" className="space-y-3 rounded-xl border border-violet-100 bg-violet-50/50 p-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><h2 id="quote-catalog-title" className="font-semibold text-violet-950">Servicios y paquetes</h2>
      <Link className="text-sm text-violet-800 underline" to="/servicios-y-tarifas" target="_blank" rel="noopener">Consultar catálogo</Link></div>
    <div className="grid gap-2 sm:grid-cols-2">
      <label>Buscar en el catálogo<input className={control} value={search} onChange={e => setSearch(e.target.value)} placeholder="Mantenimiento, software, paquetes…" /></label>
      <label>Servicio o paquete<select className={control} value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">Seleccioná una tarifa</option>{options.map(row => <option key={row.id} value={row.id}>{row.name} · {crc(row.priceCRC)}</option>)}
      </select></label>
      {fromOrder && units.length !== 1 && <label>Equipo del catálogo<select className={control} value={unit} onChange={e => setUnit(e.target.value)}>
        <option value="">Seleccioná un equipo</option>{units.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>}
    </div>
    {chosen && <p className="text-sm">{chosen.details.warrantyPolicy ? `Garantía de ${warranties[chosen.details.warrantyPolicy]} · ` : ''}
      {deliveryDays(chosen.details.minDays, chosen.details.maxDays)}{chosen.savingCRC ? ` · Ahorro ${crc(chosen.savingCRC)}` : ''}</p>}
    <button className={button} type="button" disabled={!chosen || (fromOrder && !selectedUnit)} onClick={() => {
      if (chosen) onChange({ ...draft, selections: [...draft.selections, choose(chosen, selectedUnit || undefined)] })
      setSelected('')
    }}>Agregar del catálogo</button>
    {draft.selections.map((item, i) => {
      const snapshots = lines.filter(line => line.workOrderDeviceId === item.unitId &&
        (line.commercial.revisionId === item.revisionId || (item.memberRevisionIds ?? []).includes(line.commercial.revisionId)))
      const stored = storedLines.find(line => line.commercial?.revisionId === item.revisionId || (line.commercial?.revisionId && item.memberRevisionIds?.includes(line.commercial.revisionId)))
      const current = catalog.find(row => row.revisionId === item.revisionId || row.id === stored?.commercial?.offeringId || row.name === stored?.commercial?.packageName)
      const title = current?.name ?? stored?.commercial?.packageName ?? stored?.description ?? snapshots[0]?.description ?? 'Tarifa seleccionada'
      return <div key={`${i}-${item.revisionId}`} className="min-w-0 rounded-md border border-violet-100 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{title}</p>
          <button type="button" className={button} onClick={() => modify(i)}>Quitar {item.memberRevisionIds ? 'paquete' : 'servicio'}</button></div>
        {fromOrder && <p className="text-sm text-slate-600">{units.find(row => row.id === item.unitId)?.name}</p>}
        {snapshots.map(line => <div key={line.commercial.revisionId} className="mt-2 text-sm">
          <span>{line.description} · {crc(line.unitPrice)}{line.warrantyPolicy && ` · ${warranties[line.warrantyPolicy]}`} · {deliveryDays(line.commercial.minDays, line.commercial.maxDays)}</span>
          {line.commercial.original !== line.commercial.applied && <p>Precio de lista {crc(line.commercial.original)} · diferencia {crc(line.commercial.difference)}</p>}
          {(line.commercial.description || line.commercial.exclusions || line.commercial.inclusions) && <details><summary className="cursor-pointer text-violet-800">Ver alcance</summary>
            <p>{[line.commercial.description, line.commercial.inclusions, line.commercial.exclusions].filter(Boolean).join(' ')}</p></details>}
        </div>)}
        {current?.available && (current.revisionId !== item.revisionId || current.members.some((member, index) => member.revisionId !== item.memberRevisionIds?.[index])) &&
          <button type="button" className={`${button} mt-2`} onClick={() => modify(i, { ...item, ...choose(current, item.unitId) })}>Actualizar desde catálogo</button>}
        {!item.memberRevisionIds && <AdjustmentFields selection={item} onChange={row => modify(i, row)} />}
      </div>
    })}
    {loading && <p role="status" className="text-sm">Calculando cotización…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {summary?.warnings.map((warning, index) => <p key={index} className="text-sm text-amber-900" role="status">{warning}</p>)}
    {summary?.warnings.some(value => value.includes('checklist')) && <div className="flex flex-wrap gap-3 text-sm text-violet-800">
      <Link to="/servicios-y-tarifas" target="_blank" rel="noopener" className="underline">Vincular checklists en catálogo</Link>
      {orderId && <Link to={`/ordenes/${orderId}`} target="_blank" rel="noopener" className="underline">Abrir Control de calidad de la orden</Link>}</div>}
    {summary?.units.filter(row => row.referencePercent || draft.discounts.some(saved => saved.unitId === row.unitId)).map(row =>
      <DiscountFields key={row.unitId} unit={units.find(value => value.id === row.unitId)} entry={row} draft={draft} onChange={onChange} />)}
    {!summary && draft.discounts.length > 0 && error && <button className={button} type="button" onClick={() => onChange({ ...draft, discounts: [] })}>Quitar descuentos para recalcular</button>}
    {draft.selections.length > 0 && <details className="space-y-2 rounded border border-violet-100 bg-white p-3 text-sm"><summary className="cursor-pointer">Ajustar plazo de entrega</summary>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>Mínimo en días hábiles<input className={control} type="number" min="1" max="365" value={minDays} onChange={e => setMinDays(e.target.value)} /></label>
        <label>Máximo en días hábiles<input className={control} type="number" min="1" max="365" value={maxDays} onChange={e => setMaxDays(e.target.value)} /></label>
      </div><label className="block">Motivo del plazo<input className={control} value={termReason} maxLength={500} onChange={e => setTermReason(e.target.value)} /></label>
      <button className={button} type="button" disabled={!minDays || !maxDays || Number(minDays) < 1 || Number(minDays) > Number(maxDays) || Number(maxDays) > 365 || termReason.trim().length < 5}
        onClick={() => onChange({ ...draft, term: { minDays: Number(minDays), maxDays: Number(maxDays), reason: termReason } })}>Aplicar plazo</button>
      {draft.term && <span className="ml-2">{deliveryDays(draft.term.minDays, draft.term.maxDays)}</span>}
    </details>}
  </section>
}

export function CommercialEconomics({ summary }: { summary?: CommercialSummary }) {
  if (!summary) return null
  const { economics } = summary
  const moneyOrMissing = (value: string | null) => value === null ? 'Pendiente de calcular' : crc(value)
  return <details className="rounded-md border p-3 text-sm"><summary className="cursor-pointer font-medium">Rentabilidad interna</summary>
    <dl className="mt-2 grid gap-2 sm:grid-cols-3">
      {Object.entries({ 'Ingreso esperado': economics.income, 'Ingreso neto': economics.net, 'Costo estimado': economics.cost,
        'Mano de obra imputada': economics.labor, 'Reserva de garantía': economics.reserve, 'Utilidad estimada': economics.profit }).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd className="font-medium">{moneyOrMissing(value)}</dd></div>)}
      <div><dt>Margen</dt><dd className="font-medium">{economics.margin === null ? 'Pendiente de calcular' : `${economics.margin}%`}</dd></div>
    </dl>
  </details>
}
