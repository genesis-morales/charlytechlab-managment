import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { QuoteItemInput, ServiceWarrantyPolicy } from './quotes'

export const categories = { MAINTENANCE: 'Mantenimiento', SOFTWARE: 'Software', HARDWARE: 'Hardware', DIAGNOSIS: 'Diagnóstico' }
export const warranties = { HARDWARE_MAINTENANCE: '3 meses', SOFTWARE_AFFINE: '30 días hábiles' }
export type Category = keyof typeof categories
type Pair = { deviceType: string; initialTemplateId?: string; finalTemplateId?: string }
export type Details = {
  description: string; activity?: string; inclusions?: string; exclusions?: string; warrantyPolicy?: ServiceWarrantyPolicy; warrantyConditions?: string
  minDays?: number; maxDays?: number; executionCost?: number; hours?: number; consumables?: number; wear?: number; indirect?: number; quality?: Pair[]
}
export interface Offering {
  id: string; code: string; kind: 'SERVICE' | 'PACKAGE'; active: boolean; available: boolean; revisionId: string; version: number
  category: Category | null; name: string; priceCRC: string; details: Details
  members: { id: string; revisionId: string; name: string; priceCRC: string; active: boolean }[]
  individualCRC: string | null; savingCRC: string | null
}
export interface Checklist { id: string; deviceType: string; stage: 'INITIAL' | 'FINAL'; version: number; name: string }
export type Adjustment = { kind: 'PRICE' | 'PERCENT' | 'AMOUNT' | 'COURTESY' | 'INCIDENT' | 'PROMOTION'; value: number; reason: string }
export interface Selection {
  revisionId: string; memberRevisionIds?: string[]; unitId?: string; adjust?: Adjustment; warrantyConditions?: string; warrantyReason?: string
}
export interface CommercialDraft {
  selections: Selection[]; discounts: { unitId: string; percent: number; reason: string }[]
  term?: { minDays: number; maxDays: number; reason: string }; taxCRC?: number; manualEstimates?: (number | null)[]
}
export interface CommercialSummary {
  subtotal: string; packageSaving: string; discount: string; total: string; warnings: string[]
  packages: { unitId: string | null; name: string; price: string; saving: string; exclusions?: string }[]
  units: { unitId: string; count: number; referencePercent: number; appliedPercent: number; referenceSaving: string; appliedSaving: string; margin: string | null }[]
  economics: { income: string; cost: string | null; labor: string | null; reserve: string; profit: string | null; margin: string | null; net: string | null; minimum: number; target: number; tax: string | null }
}
export interface CommercialLine {
  description: string; unitPrice: number; workOrderDeviceId?: string; warrantyPolicy?: ServiceWarrantyPolicy
  commercial: { offeringId: string; revisionId: string; packageName?: string; original: string; applied: string; difference: string;
    description?: string; inclusions?: string; exclusions?: string; warrantyConditions?: string; minDays?: number; maxDays?: number }
}
export const crc = (value: number | string) => new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 2 }).format(Number(value))
export const deliveryDays = (min?: number, max?: number) => min && max ? `${min === max ? min : `${min}–${max}`} ${max === 1 ? 'día hábil' : 'días hábiles'}` : 'A cotizar'

const key = ['commercial-catalog']
export function useCommercialCatalog() {
  return useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Offering[] }>('/commercial-catalog')).data.data })
}
export function useCommercialChecklists(enabled = true) {
  return useQuery({ queryKey: [...key, 'checklists'], enabled, queryFn: async () => (await api.get<{ data: Checklist[] }>('/commercial-catalog/checklists')).data.data })
}
export function useCatalogSave() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...body }: { id?: string; kind: Offering['kind']; name: string; category?: Category; active: boolean; priceCRC: number;
      details: Details; members?: string[]; expectedRevisionId?: string }) => id ? api.patch(`/commercial-catalog/${id}`, body) : api.post('/commercial-catalog', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  })
}
export function useCatalogAvailability() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: async (item: Offering) => api.patch(`/commercial-catalog/${item.id}/availability`, {
    active: !item.active, expectedActive: item.active, expectedRevisionId: item.revisionId,
  }), onSuccess: () => qc.invalidateQueries({ queryKey: key }) })
}

export function useCommercialPreview(payload: { items: QuoteItemInput[]; commercial: CommercialDraft; workOrderId?: string; quoteId?: string } | null) {
  return useQuery({ queryKey: ['commercial-preview', payload], enabled: Boolean(payload), retry: false,
    queryFn: async ({ signal }) => (await api.post<{ lines: CommercialLine[]; summary: CommercialSummary }>('/quotes/commercial-preview', payload, { signal })).data,
  })
}
