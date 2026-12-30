import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCreateQuote, useUpdateQuote, type ProcurementMode, type Quote, type QuoteItemInput, type ServiceWarrantyPolicy } from '../../api/quotes'
import { useCustomers } from '../../api/customers'
import { useInventoryItems } from '../../api/inventory'
import { useWorkOrder } from '../../api/workorders'
import { crc, useCommercialCatalog, useCommercialChecklists, useCommercialPreview, type CommercialDraft } from '../../api/commercial'
import { intakeError } from '../../api/intakes'
import { CommercialEconomics, CommercialQuoteFields } from './CommercialQuoteFields'

type ItemType = 'part' | 'labor' | 'service' | 'other'

const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  part: 'Repuesto', labor: 'Mano de obra', service: 'Servicio', other: 'Otro',
}

interface ItemRow {
  description: string
  itemType: ItemType
  quantity: string
  unitPrice: string
  notes: string
  workOrderDeviceId: string
  inventoryItemId?: string
  qualityServiceCode: string
  procurementMode: ProcurementMode | ''
  importCostsCRC: string
  warrantyPolicy: ServiceWarrantyPolicy | ''
  initialTemplateId: string
  finalTemplateId: string
  estimatedCost: string
  conceptType?: QuoteItemInput['conceptType']
  warrantyConditions: string
}

const EMPTY_ITEM: ItemRow = {
  description: '', itemType: 'part', quantity: '1', unitPrice: '', notes: '', workOrderDeviceId: '',
  qualityServiceCode: '', procurementMode: '', importCostsCRC: '', warrantyPolicy: '',
  initialTemplateId: '', finalTemplateId: '', estimatedCost: '', warrantyConditions: '',
}

function fmtMoney(n: number) {
  return new Intl.NumberFormat('es-CR', {
    style: 'currency', currency: 'CRC', maximumFractionDigits: 0,
  }).format(n)
}

export default function QuoteForm({ initial }: { initial?: Quote }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const presetClienteId = initial?.customerId ?? params.get('clienteId') ?? ''
  const presetOrdenId = initial?.workOrderId ?? params.get('ordenId') ?? ''

  const [customerId, setCustomerId] = useState(presetClienteId)
  const [customerSearch, setCustomerSearch] = useState('')
  const [workOrderId] = useState(presetOrdenId)
  const [expectedUpdatedAt] = useState(initial?.updatedAt)
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [terms, setTerms] = useState(initial?.terms ?? '')
  const [validUntil, setValidUntil] = useState(initial?.validUntil
    ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Costa_Rica' }).format(new Date(initial.validUntil)) : '')
  const [items, setItems] = useState<ItemRow[]>(initial?.items.filter(item => !item.commercial?.offeringId).map((item, i) => ({
    description: item.description, itemType: item.itemType, quantity: String(item.quantity),
    unitPrice: String(item.unitPrice), notes: item.notes ?? '', workOrderDeviceId: item.workOrderDeviceId ?? '',
    inventoryItemId: item.inventoryItemId ?? undefined,
    qualityServiceCode: item.qualityServiceCode ?? '', procurementMode: item.procurementMode ?? '',
    importCostsCRC: item.importCostsCRC ?? '', warrantyPolicy: item.warrantyPolicy ?? '',
    initialTemplateId: item.initialTemplateId ?? '', finalTemplateId: item.finalTemplateId ?? '',
    estimatedCost: initial?.commercialDraft?.manualEstimates?.[i]?.toString() ?? '',
    conceptType: item.commercial?.conceptType, warrantyConditions: item.commercial?.warrantyConditions ?? '',
  })) ?? [{ ...EMPTY_ITEM }])
  const [commercial, setCommercial] = useState<CommercialDraft>(initial?.commercialDraft ?? { selections: [], discounts: [] })
  const [error, setError] = useState('')

  const create = useCreateQuote()
  const update = useUpdateQuote(initial?.id ?? '')
  const order = useWorkOrder(workOrderId)
  const controlled = initial?.workflowVersion === 1 || (!initial && order.data?.devices.some(unit => unit.workflowVersion === 1))
  const catalog = useCommercialCatalog()
  const checklists = useCommercialChecklists(Boolean(controlled))
  const selectable = order.data?.devices.filter(unit => unit.workflowVersion === 1) ?? []
  const units = selectable.map((unit, index) => ({ id: unit.id, name: `${index + 1} · ${[unit.device.deviceType, unit.device.brand, unit.device.model].filter(Boolean).join(' · ')}` }))
  const { data: inventory } = useInventoryItems({ category: 'SPARE_PART', limit: 100 })
  const { data: customersData } = useCustomers({ q: customerSearch || undefined, limit: 8 })

  function updateItem(idx: number, field: keyof ItemRow, val: string) {
    setItems((prev) => prev.map((it, i) => i === idx ? { ...it, [field]: val } : it))
  }

  function addItem() { setItems((prev) => [...prev, { ...EMPTY_ITEM }]) }
  function removeItem(idx: number) {
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }

  function setCatalogDraft(value: CommercialDraft) {
    setCommercial(value)
    if (value.selections.length) setItems(current => current.filter(row => row.description || row.unitPrice))
  }

  const hasCommercial = Boolean(commercial.selections.length || initial?.commercialDraft || commercial.taxCRC !== undefined || items.some(row => row.estimatedCost))
  const manual = items.filter(item => item.description.trim() || item.unitPrice)
  const inputItems: QuoteItemInput[] = manual.map((it, idx) => ({
    description: it.description, itemType: it.itemType, quantity: Number(it.quantity) || 1, unitPrice: Number(it.unitPrice) || 0,
    notes: it.notes || undefined, position: idx, inventoryItemId: it.inventoryItemId,
    workOrderDeviceId: controlled ? it.workOrderDeviceId || (units.length === 1 ? units[0].id : undefined) : undefined,
    qualityServiceCode: controlled ? it.qualityServiceCode || undefined : undefined,
    initialTemplateId: controlled && ['service', 'labor'].includes(it.itemType) ? it.initialTemplateId || undefined : undefined,
    finalTemplateId: controlled && ['service', 'labor'].includes(it.itemType) ? it.finalTemplateId || undefined : undefined,
    procurementMode: controlled && it.itemType === 'part' ? it.procurementMode || undefined : undefined,
    importCostsCRC: controlled && it.itemType === 'part' && it.procurementMode === 'IMPORTED' ? Number(it.importCostsCRC) : undefined,
    warrantyPolicy: ['service', 'labor'].includes(it.itemType) ? it.warrantyPolicy || undefined : undefined,
    conceptType: it.itemType === 'other' ? it.conceptType : undefined,
    warrantyConditions: ['service', 'labor'].includes(it.itemType) ? it.warrantyConditions || undefined : undefined,
  }))
  const draft = { ...commercial, manualEstimates: manual.map(row => row.estimatedCost === '' ? null : Number(row.estimatedCost)) }
  const previewValue = hasCommercial ? JSON.stringify({ items: inputItems, commercial: draft, workOrderId: workOrderId || undefined, quoteId: initial?.id }) : ''
  const [prepared, setPrepared] = useState('')
  useEffect(() => { const timer = setTimeout(() => setPrepared(previewValue), 220); return () => clearTimeout(timer) }, [previewValue])
  const preview = useCommercialPreview(prepared && prepared === previewValue ? JSON.parse(prepared) : null)

  const total = items.reduce((acc, it) => {
    const qty = parseFloat(it.quantity) || 0
    const price = parseFloat(it.unitPrice) || 0
    return acc + qty * price
  }, 0)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!customerId && !presetOrdenId) {
      setError('Seleccione un cliente o ingrese desde una orden de trabajo')
      return
    }
    if (!inputItems.length && !commercial.selections.length) { setError('Agregá un servicio, un paquete o un concepto.'); return }
    try {
      const payload = {
        notes: initial ? notes : notes || undefined,
        terms: initial ? terms : terms || undefined,
        validUntil: validUntil || undefined,
        items: inputItems, commercial: hasCommercial ? draft : undefined,
      }
      if (initial) {
        await update.mutateAsync({ ...payload, expectedUpdatedAt })
        navigate(`/cotizaciones/${initial.id}`)
      } else {
        const result = await create.mutateAsync({ ...payload, customerId: customerId || undefined,
          workOrderId: workOrderId || undefined, workflowVersion: controlled ? 1 : undefined })
        navigate(`/cotizaciones/${result.id}`)
      }
    } catch (err: unknown) {
      const e = err as { response?: { data?: { error?: unknown } } }
      const raw = e?.response?.data?.error
      setError(typeof raw === 'string' ? raw : 'Error al crear la cotización')
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Cliente */}
      {!presetOrdenId && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Cliente <span className="text-red-500">*</span>
          </label>
          {presetClienteId ? (
            <p className="text-sm text-gray-600 border rounded-md px-3 py-2 bg-gray-50">
              Cliente preseleccionado (ID: {presetClienteId})
            </p>
          ) : (
            <>
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Buscar cliente…"
                className="w-full border rounded-md px-3 py-2 text-sm mb-1"
              />
              {customersData && customersData.data.length > 0 && !customerId && (
                <div className="border rounded-md divide-y max-h-36 overflow-y-auto">
                  {customersData.data.map((c) => (
                    <button key={c.id} type="button"
                      onClick={() => { setCustomerId(c.id); setCustomerSearch(`${c.name} — ${c.phone}`) }}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50">
                      {c.name} — {c.phone}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {presetOrdenId && (
        <div className="rounded-md bg-blue-50 border border-blue-100 p-3 text-sm text-blue-800">
          Cotización vinculada a orden <strong>{order.data?.number ?? initial?.workOrder?.number ?? '…'}</strong>
        </div>
      )}

      {/* Notas y vigencia */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="quote-valid-until" className="block text-sm font-medium text-gray-700 mb-1">Válida hasta (fin del día en Costa Rica)</label>
          <input id="quote-valid-until" type="date" required={Boolean(controlled)} value={validUntil} onChange={(e) => setValidUntil(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Notas</label>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm"
            placeholder="Plazo sujeto a disponibilidad de piezas…" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Términos / condiciones</label>
        <textarea value={terms} onChange={(e) => setTerms(e.target.value)} rows={2}
          className="w-full border rounded-md px-3 py-2 text-sm"
          placeholder="Condiciones acordadas para esta cotización" />
      </div>

      {(!workOrderId || controlled || initial?.commercialDraft) && <CommercialQuoteFields catalog={catalog.data ?? []} draft={commercial} onChange={setCatalogDraft}
        units={units} fromOrder={Boolean(workOrderId)} orderId={workOrderId || undefined} lines={preview.data?.lines ?? []}
        storedLines={initial?.items ?? []} summary={preview.data?.summary}
        loading={hasCommercial && (prepared !== previewValue || preview.isFetching)} error={catalog.error || preview.error ? intakeError(catalog.error ?? preview.error) : undefined} />}

      {/* Items */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold text-gray-800">Repuestos, licencias y otros conceptos</h3>
          <button type="button" onClick={addItem} className="text-sm text-blue-600 hover:underline">
            + Agregar concepto
          </button>
        </div>

        <div className="space-y-2">
          {/* Encabezado */}
          <div className="hidden sm:grid sm:grid-cols-12 gap-2 text-xs text-gray-500 px-1">
            <span className="col-span-4">Descripción</span>
            <span className="col-span-2">Tipo</span>
            <span className="col-span-1 text-right">Cant.</span>
            <span className="col-span-2 text-right">Precio unit. ₡</span>
            <span className="col-span-2 text-right">Subtotal</span>
            <span className="col-span-1" />
          </div>

          {items.map((it, idx) => {
            const sub = (parseFloat(it.quantity) || 0) * (parseFloat(it.unitPrice) || 0)
            return (
              <div key={idx} className="grid grid-cols-12 gap-2 items-start border rounded-md p-2 bg-gray-50">
                {controlled && <label className="col-span-12 text-sm">
                  Equipo del renglón
                  <select required value={it.workOrderDeviceId || (units.length === 1 ? units[0].id : '')} onChange={e => {
                    setItems(current => current.map((item, i) => i === idx ? { ...item, workOrderDeviceId: e.target.value, initialTemplateId: '', finalTemplateId: '' } : item))
                  }}
                    className="block w-full rounded border px-2 py-1.5 bg-white">
                    <option value="">Seleccioná un equipo</option>
                    {order.data?.devices.filter(unit => unit.workflowVersion === 1).map((unit, index) =>
                      <option key={unit.id} value={unit.id}>
                        {index + 1} · {[unit.device.deviceType, unit.device.brand, unit.device.model, unit.device.serialNumber].filter(Boolean).join(' · ')}
                      </option>)}
                  </select>
                </label>}
                {controlled && (it.itemType === 'service' || it.itemType === 'labor') && <div className="col-span-12 grid gap-2 sm:grid-cols-2">
                  {(['INITIAL', 'FINAL'] as const).map(stage => {
                    const key = stage === 'INITIAL' ? 'initialTemplateId' : 'finalTemplateId'
                    const device = selectable.find(unit => unit.id === it.workOrderDeviceId || (selectable.length === 1 && !it.workOrderDeviceId))?.device.deviceType.trim().toLowerCase()
                    return <label key={stage} className="text-sm">{stage === 'INITIAL' ? 'Checklist inicial' : 'Checklist final'}
                      <select className="block w-full rounded border p-2" value={it[key]} onChange={e => updateItem(idx, key, e.target.value)}>
                        <option value="">{it.qualityServiceCode ? 'Conservar checklist histórico' : 'Por configurar'}</option>
                        {checklists.data?.filter(row => row.deviceType === device && row.stage === stage).map(row =>
                          <option key={row.id} value={row.id}>{row.name} · v{row.version}</option>)}
                      </select>
                    </label>
                  })}
                </div>}
                {controlled && (it.itemType === 'service' || it.itemType === 'labor') && <label className="col-span-12 text-sm">
                  Política de garantía del servicio
                  <select className="block w-full rounded border px-2 py-1.5" value={it.warrantyPolicy}
                    onChange={e => updateItem(idx, 'warrantyPolicy', e.target.value)}>
                    <option value="">Seleccioná la política aplicable</option>
                    <option value="HARDWARE_MAINTENANCE">Hardware y mantenimiento · 3 meses</option>
                    <option value="SOFTWARE_AFFINE">Software y afines · 30 días hábiles</option>
                  </select>
                </label>}
                {(it.itemType === 'service' || it.itemType === 'labor') && <details className="col-span-12 text-sm"><summary className="cursor-pointer">Condiciones particulares</summary>
                  <textarea aria-label="Condiciones particulares del servicio" className="w-full rounded border p-2" maxLength={2000}
                    value={it.warrantyConditions} onChange={e => updateItem(idx, 'warrantyConditions', e.target.value)} />
                </details>}
                {controlled && it.itemType === 'part' && <div className="col-span-12 grid gap-2 sm:grid-cols-2">
                  <label className="text-sm">Origen del repuesto
                    <select className="block w-full rounded border p-2" value={it.procurementMode} onChange={e => updateItem(idx, 'procurementMode', e.target.value)}>
                      <option value="">Seleccioná el origen</option><option value="STOCK">En existencias</option>
                      <option value="NATIONAL">Pedido nacional</option><option value="IMPORTED">Pedido importado</option>
                    </select>
                  </label>
                  {it.procurementMode === 'IMPORTED' && <label className="text-sm">Gastos de importación incluidos en subtotal
                    <input className="block w-full rounded border p-2" required min={0} step=".01" type="number" value={it.importCostsCRC}
                      onChange={e => updateItem(idx, 'importCostsCRC', e.target.value)} />
                  </label>}
                  {it.procurementMode === 'STOCK' && <label className="text-sm">Repuesto en inventario
                    <select className="block w-full rounded border p-2" value={it.inventoryItemId ?? ''} required
                      onChange={e => updateItem(idx, 'inventoryItemId', e.target.value)}>
                      <option value="">Seleccioná las existencias</option>
                      {inventory?.data.map(item => <option key={item.id} value={item.id}>{item.name} · {item.quantity} disponibles</option>)}
                    </select>
                  </label>}
                </div>}
                <input
                  required
                  aria-label="Descripción del renglón"
                  value={it.description}
                  onChange={(e) => updateItem(idx, 'description', e.target.value)}
                  placeholder="Descripción *"
                  className="col-span-12 sm:col-span-4 border rounded px-2 py-1.5 text-sm bg-white"
                />
                <select
                  aria-label="Tipo de renglón"
                  value={it.conceptType ?? it.itemType}
                  onChange={(e) => {
                    const type = e.target.value
                    const conceptType = ['TRANSPORT', 'LICENSE', 'CUSTOM'].includes(type) ? type as ItemRow['conceptType'] : undefined
                    setItems(current => current.map((row, i) => i === idx ? { ...row, conceptType, itemType: conceptType ? 'other' : type as ItemType } : row))
                  }}
                  className="col-span-6 sm:col-span-2 border rounded px-2 py-1.5 text-sm bg-white"
                >
                  {(Object.entries(ITEM_TYPE_LABELS) as [ItemType, string][]).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                  <option value="TRANSPORT">Transporte</option><option value="LICENSE">Licencia</option><option value="CUSTOM">Concepto personalizado</option>
                </select>
                <input
                  type="number" min="0.01" step="0.01" aria-label="Cantidad del renglón"
                  value={it.quantity}
                  onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                  className="col-span-3 sm:col-span-1 border rounded px-2 py-1.5 text-sm text-right bg-white"
                />
                <input
                  type="number" min="0" step="0.01"
                  required
                  value={it.unitPrice}
                  onChange={(e) => updateItem(idx, 'unitPrice', e.target.value)}
                  placeholder="0"
                  aria-label="Precio unitario del renglón"
                  className="col-span-3 sm:col-span-2 border rounded px-2 py-1.5 text-sm text-right bg-white"
                />
                <span className="col-span-10 sm:col-span-2 text-sm text-right pt-2 tabular-nums">
                  {sub > 0 ? fmtMoney(sub) : '—'}
                </span>
                <button
                  type="button" onClick={() => removeItem(idx)}
                  className="col-span-2 sm:col-span-1 text-xs text-red-400 hover:text-red-600 disabled:opacity-30 text-right"
                >
                  ✕
                </button>
                {it.notes !== undefined && (
                  <input
                    value={it.notes}
                    onChange={(e) => updateItem(idx, 'notes', e.target.value)}
                    placeholder="Nota del ítem (opcional)"
                    className="col-span-12 border rounded px-2 py-1 text-xs bg-white"
                  />
                )}
                <details className="col-span-12 text-sm"><summary className="cursor-pointer text-slate-600">Costo interno opcional</summary>
                  <label>Costo estimado de este renglón<input className="block w-full rounded border p-2" type="number" min="0" step="0.01"
                    value={it.estimatedCost} onChange={e => updateItem(idx, 'estimatedCost', e.target.value)} /></label></details>
              </div>
            )
          })}
        </div>

        {/* Total */}
        <div className="flex justify-end mt-3">
          <div className="text-right">
            <span className="text-sm text-gray-500">Total estimado</span>
            {preview.data && <p className="text-sm">Subtotal {crc(preview.data.summary.subtotal)} · Ahorro de paquetes {crc(preview.data.summary.packageSaving)} · Descuento {crc(preview.data.summary.discount)}</p>}
            <p className="text-2xl font-bold tabular-nums">{preview.data ? crc(preview.data.summary.total) : hasCommercial ? '—' : fmtMoney(total)}</p>
          </div>
        </div>
      </div>

      {(hasCommercial || controlled) && <details className="rounded border p-3 text-sm"><summary className="cursor-pointer">Datos internos de la estimación</summary>
        <label>Tributos estimados confirmados en CRC <input className="block w-full rounded border p-2 sm:w-52" type="number" min="0" step="0.01"
          value={commercial.taxCRC ?? ''} onChange={e => setCommercial(current => ({ ...current, taxCRC: e.target.value ? Number(e.target.value) : undefined }))} /></label>
        <p>Dejá el campo vacío si falta confirmar la base de cálculo.</p>
      </details>}
      <CommercialEconomics summary={preview.data?.summary} />

      {error && <p className="text-sm text-red-500">{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <button type="button" onClick={() => navigate(-1)}
          className="px-4 py-2 text-sm border rounded-md hover:bg-gray-50">
          Cancelar
        </button>
        <button type="submit" disabled={create.isPending || update.isPending || (!!workOrderId && !order.data)}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50">
          {create.isPending || update.isPending ? 'Guardando…' : initial ? 'Guardar borrador' : 'Crear cotización'}
        </button>
      </div>
    </form>
  )
}
