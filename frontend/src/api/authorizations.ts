import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export type AuthorizationKind = 'DIAGNOSIS' | 'PURCHASE' | 'INTERVENTION'
export type WrittenChannel = 'WHATSAPP' | 'EMAIL' | 'SIGNED'
export const authorizationLabels = { DIAGNOSIS: 'Diagnóstico', PURCHASE: 'Compra de repuesto', INTERVENTION: 'Intervención' }
export const writtenChannels = { WHATSAPP: 'WhatsApp', EMAIL: 'Correo', SIGNED: 'Firma' }

export interface WorkAuthorization {
  id: string
  kind: AuthorizationKind
  current: boolean
  acceptedAt: string
  acceptedByRef: string
  channel: WrittenChannel
  evidenceReference: string
  writtenText: string
  scopeSnapshot: { description?: string; feeCRC?: string; totalCRC?: string; lines?: { description: string }[] }
  purchaseService?: { id: string; description: string; subtotal: string } | null
  quoteId?: string
  quoteVersionId?: string
  revocation?: { reason: string; recordedAt: string } | null
}

type WrittenEvidence = {
  channel: WrittenChannel; acceptedAt: string; acceptedByRef: string; evidenceReference: string; writtenText: string
}
export type AuthorizationScope =
  | { kind: 'DIAGNOSIS'; description: string; feeCRC: number }
  | { kind: 'INTERVENTION'; quoteVersionId: string }
  | { kind: 'PURCHASE'; quoteVersionId: string; purchaseServiceId: string }

const path = (id: string, unitId: string) => `/workorders/${id}/devices/${unitId}/authorizations`

export function useWorkAuthorizations(id: string, unitId: string, enabled = true) {
  return useQuery({
    queryKey: ['work-authorizations', id, unitId], enabled, retry: false,
    queryFn: async () => (await api.get<{ data: WorkAuthorization[] }>(path(id, unitId))).data.data,
  })
}

export function useSaveAuthorization(id: string, unitId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: WrittenEvidence & AuthorizationScope) => (await api.post(path(id, unitId), data)).data,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['work-authorizations', id, unitId] }),
        qc.invalidateQueries({ queryKey: ['quotes'] }),
      ])
    },
  })
}

export function useRevokeAuthorization(id: string, unitId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ authorizationId, reason }: { authorizationId: string; reason: string }) =>
      (await api.post(`${path(id, unitId)}/${authorizationId}/revoke`, { reason })).data,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['work-authorizations', id, unitId] }),
        qc.invalidateQueries({ queryKey: ['quotes'] }),
      ])
    },
  })
}
