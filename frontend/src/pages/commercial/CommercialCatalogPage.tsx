import { useState, type FormEvent } from 'react'
import { categories, crc, deliveryDays, useCatalogAvailability, useCatalogSave, useCommercialCatalog, useCommercialChecklists, warranties,
  type Category, type Details, type Offering } from '../../api/commercial'
import { intakeError } from '../../api/intakes'

const control = 'block w-full min-w-0 rounded-md border border-violet-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-violet-600'
const action = 'rounded-md bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50'
const secondary = 'rounded-md border border-violet-200 px-3 py-2 text-sm text-violet-800 hover:bg-violet-50'
const detailLabels = { executionCost: 'Costo directo de ejecución', hours: 'Horas de trabajo activo', consumables: 'Consumibles', wear: 'Desgaste', indirect: 'Costos indirectos' }
const names = Object.entries(categories) as [Category, string][]

function Editor({ initial, kind, catalog, onDone }: { initial?: Offering; kind: Offering['kind']; catalog: Offering[]; onDone(): void }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [category, setCategory] = useState<Category>(initial?.category ?? 'MAINTENANCE')
  const [price, setPrice] = useState(initial?.priceCRC ?? '')
  const [details, setDetails] = useState<Details>(initial?.details ?? { description: '' })
  const [members, setMembers] = useState(initial?.members.map(member => member.id) ?? [])
  const [error, setError] = useState('')
  const checklists = useCommercialChecklists(kind === 'SERVICE')
  const save = useCatalogSave()
  const types = [...new Set([...(checklists.data?.map(row => row.deviceType) ?? []), ...(details.quality?.map(row => row.deviceType) ?? [])])]
  const policy = category === 'SOFTWARE' ? 'SOFTWARE_AFFINE' : category === 'DIAGNOSIS' ? undefined : 'HARDWARE_MAINTENANCE'
  function update<K extends keyof Details>(key: K, value: Details[K]) { setDetails(current => ({ ...current, [key]: value })) }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    try {
      await save.mutateAsync({ id: initial?.id, expectedRevisionId: initial?.revisionId, kind, name, active: initial?.active ?? true,
        category: kind === 'SERVICE' ? category : undefined, priceCRC: Number(price),
        details: { ...details, activity: kind === 'SERVICE' ? details.activity || name.trim() : undefined, warrantyPolicy: kind === 'SERVICE' ? policy : undefined },
        members: kind === 'PACKAGE' ? members : undefined })
      onDone()
    } catch (cause) { setError(intakeError(cause)) }
  }
  return <form onSubmit={submit} className="space-y-4 rounded-xl border border-violet-200 bg-violet-50/60 p-4">
    <h2 className="text-lg font-semibold text-violet-950">{initial ? 'Editar' : 'Crear'} {kind === 'PACKAGE' ? 'paquete' : 'servicio'}</h2>
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Nombre comercial<input className={control} autoFocus value={name} maxLength={160} required onChange={e => setName(e.target.value)} /></label>
      {kind === 'SERVICE' && <label>Categoría<select className={control} value={category} onChange={e => setCategory(e.target.value as Category)}>
        {names.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>}
      <label>Precio en colones<input className={control} required min="0" step="0.01" type="number" value={price} onChange={e => setPrice(e.target.value)} /></label>
    </div>
    <label className="block">Descripción y alcance<textarea className={control} value={details.description} onChange={e => update('description', e.target.value)} maxLength={2000} /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Inclusiones<textarea className={control} value={details.inclusions ?? ''} onChange={e => update('inclusions', e.target.value)} maxLength={2000} /></label>
      <label>Exclusiones<textarea className={control} value={details.exclusions ?? ''} onChange={e => update('exclusions', e.target.value)} maxLength={2000} /></label>
      <label>Plazo mínimo en días hábiles<input className={control} type="number" min="1" max="365" value={details.minDays ?? ''} onChange={e => update('minDays', e.target.value ? Number(e.target.value) : undefined)} /></label>
      <label>Plazo máximo en días hábiles<input className={control} type="number" min="1" max="365" value={details.maxDays ?? ''} onChange={e => update('maxDays', e.target.value ? Number(e.target.value) : undefined)} /></label>
    </div>
    {kind === 'PACKAGE' ? <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="font-medium">Servicios del paquete</legend>
      {catalog.filter(row => row.kind === 'SERVICE' && row.category !== 'DIAGNOSIS' && (row.active || members.includes(row.id))).map(row => <label key={row.id} className="flex items-start gap-2">
        <input type="checkbox" checked={members.includes(row.id)} onChange={e => setMembers(value => e.target.checked ? [...value, row.id] : value.filter(id => id !== row.id))} />{row.name}
      </label>)}
    </fieldset> : <>
      <p className="text-sm">Garantía de la categoría · {policy ? warranties[policy] : 'Sin política de garantía registrada'}</p>
      {policy && <label className="block">Condiciones particulares de garantía<textarea className={control} maxLength={2000}
        value={details.warrantyConditions ?? ''} onChange={e => update('warrantyConditions', e.target.value)} /></label>}
      <details className="space-y-3 rounded-md border border-violet-100 bg-white p-3"><summary className="cursor-pointer font-medium">Configuración técnica y costos</summary>
        <label className="block">Actividad facturable para detectar duplicados<input className={control} value={details.activity ?? ''} maxLength={100}
          placeholder={name || 'Nombre del servicio'} onChange={e => update('activity', e.target.value)} /></label>
        <div className="grid gap-3 sm:grid-cols-2">{(Object.entries(detailLabels) as [keyof typeof detailLabels, string][]).map(([key, label]) =>
          <label key={key}>{label}<input className={control} type="number" step="0.01" min="0" value={details[key] ?? ''} onChange={e => update(key, e.target.value ? Number(e.target.value) : undefined)} /></label>)}</div>
        <h3 className="font-medium">Checklists publicados</h3>
        {types.length === 0 && <p className="text-sm">Publicá las plantillas de prueba aprobadas desde Control de calidad en una orden.</p>}
        {types.map(deviceType => <fieldset key={deviceType} className="grid gap-2 sm:grid-cols-2"><legend className="capitalize">{deviceType}</legend>
          {(['INITIAL', 'FINAL'] as const).map(stage => {
            const key = stage === 'INITIAL' ? 'initialTemplateId' : 'finalTemplateId'
            const row = details.quality?.find(item => item.deviceType === deviceType)
            return <label key={stage}>{stage === 'INITIAL' ? 'Control inicial' : 'Control final'}<select className={control} value={row?.[key] ?? ''}
              onChange={e => update('quality', [...(details.quality ?? []).filter(item => item.deviceType !== deviceType), { ...row, deviceType, [key]: e.target.value || undefined }])}>
              <option value="">Por configurar</option>
              {checklists.data?.filter(item => item.deviceType === deviceType && item.stage === stage).map(item =>
                <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
            </select></label>
          })}
        </fieldset>)}
      </details>
    </>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2"><button className={action} disabled={save.isPending}>Guardar tarifa</button>
      <button className={secondary} type="button" onClick={onDone}>Cancelar</button></div>
  </form>
}

export default function CommercialCatalogPage() {
  const catalog = useCommercialCatalog()
  const availability = useCatalogAvailability()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'ALL' | 'PACKAGE' | Category>('ALL')
  const [includeInactive, setIncludeInactive] = useState(false)
  const [edit, setEdit] = useState<{ kind: Offering['kind']; initial?: Offering }>()
  const rows = catalog.data ?? []
  const visible = rows.filter(item => (item.active || includeInactive) && (filter === 'ALL' || item.category === filter || item.kind === filter) &&
    `${item.name} ${item.details.description}`.toLocaleLowerCase('es-CR').includes(search.trim().toLocaleLowerCase('es-CR')))
  return <main className="mx-auto max-w-5xl space-y-4 pb-8">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold text-violet-950">Servicios y tarifas</h1>
      <div className="flex flex-wrap gap-2"><button className={action} onClick={() => setEdit({ kind: 'SERVICE' })}>Nuevo servicio</button>
        <button className={secondary} onClick={() => setEdit({ kind: 'PACKAGE' })}>Nuevo paquete</button></div></div>
    {edit && <Editor key={edit.initial?.revisionId ?? edit.kind} {...edit} catalog={rows} onDone={() => setEdit(undefined)} />}
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="sm:col-span-2"><span className="sr-only">Buscar servicios y paquetes</span><input className={control} placeholder="Buscar servicios y paquetes" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label><span className="sr-only">Categoría del catálogo</span><select className={control} value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
        <option value="ALL">Todas las categorías</option>{names.map(([key, label]) => <option key={key} value={key}>{label}</option>)}<option value="PACKAGE">Paquetes comerciales</option>
      </select></label>
    </div>
    <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-700"><p>Servicios individuales por equipo · hasta 10% con 2, 15% con 3 y 20% con 4 o más, según margen.</p>
      <label><input type="checkbox" checked={includeInactive} onChange={e => setIncludeInactive(e.target.checked)} /> Mostrar inactivos</label></div>
    {(catalog.error || availability.error) && <p role="alert">{intakeError(catalog.error ?? availability.error)}</p>}
    {catalog.isLoading && <p role="status">Consultando tarifas…</p>}
    {catalog.data && !visible.length && <p>Sin resultados para esta búsqueda.</p>}
    <ul className="grid gap-3 md:grid-cols-2">{visible.map(item => <li key={item.id} className="min-w-0 rounded-xl border border-violet-100 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-medium text-violet-700">{item.category ? categories[item.category] : 'Paquete comercial'}</p>
        <h2 className="font-semibold text-violet-950">{item.name}</h2></div><strong className="text-lg text-violet-950">{crc(item.priceCRC)}</strong></div>
      <p className="mt-2 text-sm">{item.details.warrantyPolicy ? `Garantía de ${warranties[item.details.warrantyPolicy]} · ` : ''}{deliveryDays(item.details.minDays, item.details.maxDays)}</p>
      {item.members.length > 0 && <div className="mt-2 text-sm"><p>Individual {crc(item.individualCRC ?? 0)} · Ahorro {crc(item.savingCRC ?? 0)}</p>
        <ul className="list-inside list-disc">{item.members.map(member => <li key={member.id}>{member.name}</li>)}</ul></div>}
      <details className="mt-2 text-sm"><summary className="cursor-pointer text-violet-800">Alcance y condiciones</summary>
        <p className="mt-1 whitespace-pre-wrap">{item.details.description}</p>
        {item.details.inclusions && <p>Incluye {item.details.inclusions}</p>}
        {item.details.exclusions && <p>{item.details.exclusions}</p>}
        {item.details.warrantyConditions && <p>{item.details.warrantyConditions}</p>}
      </details>
      {!item.available && <p className="mt-2 text-sm text-amber-900">{item.active ? 'Revisá los miembros y el precio de este paquete.' : 'Inactivo'}</p>}
      <div className="mt-3 flex flex-wrap gap-2"><button className={secondary} onClick={() => { setEdit({ kind: item.kind, initial: item }); window.scrollTo(0, 0) }}>Editar</button>
        <button className={secondary} disabled={availability.isPending} onClick={() => availability.mutate(item)}>{item.active ? 'Desactivar' : 'Activar'}</button></div>
    </li>)}</ul>
  </main>
}
