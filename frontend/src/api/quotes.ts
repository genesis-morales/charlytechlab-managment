import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export type QuoteStatus =
  | 'DRAFT' | 'SENT' | 'AWAITING_APPROVAL' | 'APPROVED'
  | 'REJECTED' | 'CONVERTED' | 'EXPIRED'

export type PaymentMethod = 'CASH' | 'SINPE' | 'BANK_TRANSFER' | 'OTHER'
export type AllowedPaymentMethod = Exclude<PaymentMethod, 'OTHER'>
export const ALLOWED_PAYMENT_METHODS = ['CASH', 'SINPE', 'BANK_TRANSFER'] as const

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  DRAFT: 'Borrador',
  SENT: 'Enviada',
  AWAITING_APPROVAL: 'Esperando aprobación',
  APPROVED: 'Aprobada',
  REJECTED: 'Rechazada',
  CONVERTED: 'Convertida',
  EXPIRED: 'Expirada',
}

export const QUOTE_STATUS_COLORS: Record<QuoteStatus, string> = {
  DRAFT: 'bg-gray-100 text-gray-600',
  SENT: 'bg-blue-100 text-blue-700',
  AWAITING_APPROVAL: 'bg-orange-100 text-orange-700',
  APPROVED: 'bg-teal-100 text-teal-700',
  REJECTED: 'bg-red-100 text-red-700',
  CONVERTED: 'bg-green-100 text-green-700',
  EXPIRED: 'bg-gray-200 text-gray-500',
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Efectivo',
  SINPE: 'SINPE Móvil',
  BANK_TRANSFER: 'Transferencia',
  OTHER: 'Otro',
}

export interface QuoteItem {
  id: string
  description: string
  itemType: 'part' | 'labor' | 'service' | 'other'
  quantity: number
  unitPrice: number
  subtotal: number
  notes?: string | null
  position: number
  workOrderDeviceId?: string | null
  inventoryItemId?: string | null
  qualityServiceCode?: string | null
  procurementMode?: ProcurementMode | null
  importCostsCRC?: string | null
  warrantyPolicy?: ServiceWarrantyPolicy | null
  initialTemplateId?: string | null
  finalTemplateId?: string | null
  commercial?: (Partial<CommercialLine['commercial']> & { conceptType?: QuoteItemInput['conceptType'] }) | null
}
export type ProcurementMode = 'STOCK' | 'NATIONAL' | 'IMPORTED'
export type ServiceWarrantyPolicy = 'HARDWARE_MAINTENANCE' | 'SOFTWARE_AFFINE'

export interface QuoteVersionSummary {
  id: string
  version: number
  createdAt: string
  issuedAt?: string | null
  sealedAt?: string | null
  acceptThrough?: string | null
}
export interface IssuedQuote extends QuoteVersionSummary {
  snapshot: { folio: string; total: string; units: { unitId: string; label: string }[] }
  units: { id: string; workOrderDeviceId: string; totalCRC: string;
    services: { id: string; description: string; itemType: string; subtotal: string }[] }[]
}

export type QuoteItemInput = {
  description: string; itemType: string; quantity: number; unitPrice: number; notes?: string; position?: number
  workOrderDeviceId?: string
  inventoryItemId?: string
  qualityServiceCode?: string
  procurementMode?: ProcurementMode
  importCostsCRC?: number
  warrantyPolicy?: ServiceWarrantyPolicy
  initialTemplateId?: string
  finalTemplateId?: string
  conceptType?: 'TRANSPORT' | 'LICENSE' | 'CUSTOM'
  warrantyConditions?: string
}

export interface Payment {
  id: string
  amount: number
  method: PaymentMethod
  reference?: string | null
  notes?: string | null
  paidAt: string
  isVoided: boolean
  voidedAt?: string | null
  voidReason?: string | null
  transactionId?: string | null
  fundsVerified?: boolean
  quoteVersionId?: string | null
  reconciliationId?: string | null
}

export interface Quote {
  id: string
  number: string
  workflowVersion?: number | null
  commercialDraft?: CommercialDraft | null
  commercialSummary?: CommercialSummary | null
  workOrderId?: string | null
  customerId?: string | null
  status: QuoteStatus
  total: number
  validUntil?: string | null
  notes?: string | null
  terms?: string | null
  approvedAt?: string | null
  approvedBy?: string | null
  rejectedAt?: string | null
  rejectedReason?: string | null
  createdAt: string
  updatedAt: string
  customer?: { id: string; name: string; phone: string; email?: string | null } | null
  workOrder?: { id: string; number: string } | null
  items: QuoteItem[]
  payments: Payment[]
  versions?: QuoteVersionSummary[]
}

export interface QuoteSummary {
  id: string
  number: string
  status: QuoteStatus
  total: number
  createdAt: string
  customer?: { id: string; name: string; phone: string } | null
  workOrder?: { id: string; number: string } | null
  _count?: { items: number; payments: number }
}

export interface PaymentSummary {
  total: number | string
  registered: string
  withConfirmedEntry: string
  confirmedForQuote: string
  pendingReconciliation: string
  accountingBalance: string
  balanceIfReconciled: string
  canRegister: boolean
}

export interface ListMeta { total: number; page: number; limit: number; pages: number }

interface ListParams {
  q?: string; customerId?: string; workOrderId?: string
  status?: string; page?: number; limit?: number
}

// ---- Hooks ----

export function useQuotes(params: ListParams = {}) {
  return useQuery<{ data: QuoteSummary[]; meta: ListMeta }>({
    queryKey: ['quotes', params],
    queryFn: async () => (await api.get('/quotes', { params })).data,
  })
}

export function useQuote(id: string) {
  return useQuery<Quote>({
    queryKey: ['quotes', id],
    queryFn: async () => (await api.get(`/quotes/${id}`)).data,
    enabled: !!id,
  })
}

export function useQuotePayments(id: string) {
  return useQuery<{ data: (Payment & { ledgerConfirmed: boolean })[]; summary: PaymentSummary }>({
    queryKey: ['quotes', id, 'payments'],
    queryFn: async () => (await api.get(`/quotes/${id}/payments`)).data,
    enabled: !!id,
  })
}

export function useQuotePdfData(id: string, enabled = false) {
  return useQuery({
    queryKey: ['quotes', id, 'pdf-data'],
    queryFn: async () => (await api.get(`/quotes/${id}/pdf-data`)).data,
    enabled,
  })
}

export function useCreateQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: {
      workOrderId?: string; customerId?: string
      workflowVersion?: 1
      notes?: string; terms?: string; validUntil?: string
      items: QuoteItemInput[]; commercial?: CommercialDraft
    }) => (await api.post('/quotes', data)).data as Pick<Quote, 'id' | 'number'>,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quotes'] }),
  })
}

export function useUpdateQuote(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: {
      notes?: string; terms?: string; validUntil?: string
      expectedUpdatedAt?: string
      items?: QuoteItemInput[]; commercial?: CommercialDraft
    }) => (await api.patch(`/quotes/${id}`, data)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quotes'] }),
  })
}

export function useIssueQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      (await api.post<{ id: string; version: number }>(`/quotes/${id}/versions/issue`, { expectedUpdatedAt })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quotes'] }),
  })
}

export function useIssuedQuote(id: string, versionId: string) {
  return useQuery({
    queryKey: ['quotes', id, 'versions', versionId], enabled: !!id && !!versionId,
    queryFn: async () => (await api.get<IssuedQuote>(`/quotes/${id}/versions/${versionId}`)).data,
  })
}

export async function downloadIssuedQuote(id: string, versionId: string, filename: string) {
  const { data } = await api.get<Blob>(`/quotes/${id}/versions/${versionId}/document`, { responseType: 'blob' })
  const url = URL.createObjectURL(data)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename + '.html'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function useSendQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => (await api.post(`/quotes/${id}/send`)).data,
    onSuccess: (_d, id) => qc.invalidateQueries({ queryKey: ['quotes', id] }),
  })
}

export function useApproveQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, approvedBy, notes }: { id: string; approvedBy: string; notes?: string }) =>
      (await api.post(`/quotes/${id}/approve`, { approvedBy, notes })).data,
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ['quotes', v.id] }),
  })
}

export function useRejectQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) =>
      (await api.post(`/quotes/${id}/reject`, { reason })).data,
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ['quotes', v.id] }),
  })
}

export function useAddPayment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ quoteId, ...data }: {
      quoteId: string; amount: number; method: AllowedPaymentMethod
      reference?: string; notes?: string; paidAt?: string
    }) => (await api.post(`/quotes/${quoteId}/payments`, data)).data,
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['quotes', v.quoteId] })
      qc.invalidateQueries({ queryKey: ['quotes', v.quoteId, 'payments'] })
    },
  })
}

export function useVoidPayment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ quoteId, paymentId, reason }: { quoteId: string; paymentId: string; reason: string }) =>
      (await api.post(`/quotes/${quoteId}/payments/${paymentId}/void`, { reason })).data,
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['quotes', v.quoteId] })
      qc.invalidateQueries({ queryKey: ['quotes', v.quoteId, 'payments'] })
    },
  })
}
import type { CommercialDraft, CommercialLine, CommercialSummary } from './commercial'
