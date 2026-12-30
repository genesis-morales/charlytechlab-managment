import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { api } from '../lib/api'
import { operationKey } from '../lib/operation-key'
import { useAuthStore } from '../store/auth.store'
import type { Device, WorkOrderDeviceStatus } from './workorders'

export const photoViews = {
  TOP: 'Parte superior', BASE: 'Base', DISPLAY: 'Pantalla', KEYBOARD: 'Teclado',
  LEFT_SIDE: 'Lado izquierdo', RIGHT_SIDE: 'Lado derecho', SERIAL: 'Identificación y serie',
  DAMAGE: 'Daños visibles', INTERNAL_FINDING: 'Hallazgo interno', OTHER: 'Otra',
} as const
export const requiredPhotoViews = ['TOP', 'BASE', 'DISPLAY', 'KEYBOARD', 'LEFT_SIDE', 'RIGHT_SIDE', 'SERIAL', 'DAMAGE'] as const
export const functionStates = {
  FUNCTIONAL: 'Funcional', DEFECTIVE: 'Defectuoso', NOT_CHECKED: 'No verificado', NOT_APPLICABLE: 'No aplica',
} as const
export type PhotoView = keyof typeof photoViews
export type Stage = 'PICKUP' | 'WORKSHOP'
export type IntakeFields = {
  problemReported: string
  observations: {
    physicalCondition: string
    functions: { name: string; state: keyof typeof functionStates; detail?: string }[]
    internalNotes?: string
    photoOmissions: { view: PhotoView; reason: string }[]
  }
  accessories: { name: string; quantity: number; condition: string }[]
}
export type IntakeEntry = {
  stage: Stage
  device: { existingDeviceId: string } | { newDevice: { deviceType: string; brand: string; model: string; serialNumber?: string } }
  records: IntakeFields
}
export type IntakeRecord = IntakeFields & {
  id: string; stage: Stage; revision: number; correctionReason: string | null; observedAt: string
  updatedAt: string; finalizedAt: string | null; copyDigest: string | null
  evidence: { evidenceId: string; view: PhotoView; evidence: { state: 'PENDING' | 'AVAILABLE' | 'REMOVED' } }[]
}
type IntakeDevice = Pick<Device, 'id' | 'deviceType' | 'brand' | 'model' | 'serialNumber'>
type HistoryDevice = IntakeDevice & {
  workOrderDevices: { status: WorkOrderDeviceStatus; workOrder: { id: string; number: string; createdAt: string } }[]
}

export function useIntakeCapabilities() {
  return useQuery({
    queryKey: ['intake-capabilities'],
    queryFn: async () => {
      try { return (await api.get<{ version: 1 | null; handover?: boolean }>('/workorders/intake-capabilities')).data }
      catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) return { version: null, handover: false }
        throw error
      }
    },
    retry: false,
  })
}

export function useIntakeDevices(customerId: string, q: string, enabled: boolean, page: number) {
  const params = { customerId, q: q.trim() || undefined, limit: 15, page }
  return useQuery({
    queryKey: ['intake-devices', params],
    enabled: !!customerId && enabled,
    queryFn: async () => (await api.get<{ data: HistoryDevice[]; meta: { pages: number } }>('/devices', { params })).data,
  })
}

export const intakePath = (orderId: string, unitId: string) => `/workorders/${orderId}/devices/${unitId}/intakes`
const intakeRecordPath = (orderId: string, unitId: string, intakeId: string) => `${intakePath(orderId, unitId)}/${intakeId}`
export const intakeQueryKey = (orderId: string, unitId: string) => ['intakes', orderId, unitId]

export function useIntakeRecords(orderId: string, unitId: string, enabled: boolean) {
  return useQuery({
    queryKey: intakeQueryKey(orderId, unitId), enabled,
    queryFn: async () => (await api.get<{ data: IntakeRecord[] }>(intakePath(orderId, unitId))).data.data,
    retry: false,
  })
}

export const openIntakeOrder = async (customerId: string, receptions: IntakeEntry[], notes: string) =>
  (await api.post<{ id: string }>('/workorders', { customerId, receptions, notes: notes.trim() || undefined, workflowVersion: 1 })).data
export const appendIntakeUnit = (orderId: string, reception: IntakeEntry) =>
  api.post(`/workorders/${orderId}/devices`, { reception, workflowVersion: 1 })
export const openIntakeRevision = (orderId: string, unitId: string, fields: IntakeFields, stage: Stage, correctionReason?: string) =>
  api.post(intakePath(orderId, unitId), { ...fields, stage, correctionReason })
export const saveIntake = (orderId: string, unitId: string, record: IntakeRecord, fields: IntakeFields) =>
  api.patch(intakeRecordPath(orderId, unitId, record.id), { ...fields, expectedUpdatedAt: record.updatedAt })
export const finalizeIntake = (orderId: string, unitId: string, record: IntakeRecord, fields: IntakeFields) =>
  api.post(`${intakeRecordPath(orderId, unitId, record.id)}/finalize`, { ...fields, expectedUpdatedAt: record.updatedAt })

export async function uploadIntakePhoto(orderId: string, unitId: string, intakeId: string, view: PhotoView, file: File) {
  const url = `${intakeRecordPath(orderId, unitId, intakeId)}/evidence?view=${view}`
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
  const user = useAuthStore.getState().user?.id
  const key = operationKey(JSON.stringify({ user, url, digest, type: file.type }))
  const form = new FormData()
  form.append('file', file)
  await api.post(url, form, { headers: { 'Idempotency-Key': key } })
}

export async function downloadIntake(orderId: string, unitId: string, intakeId: string, evidenceId?: string) {
  const resource = evidenceId ? `/evidence/${evidenceId}/content` : '/copy'
  const { data } = await api.get<Blob>(intakeRecordPath(orderId, unitId, intakeId) + resource, { responseType: 'blob' })
  const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[data.type]
  const url = URL.createObjectURL(data)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = evidenceId ? `evidencia.${extension ?? 'bin'}` : 'recepcion.html'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function intakeError(error: unknown) {
  if (isAxiosError(error) && typeof error.response?.data?.error === 'string') return error.response.data.error
  return 'No se pudo completar la operación. Intentá de nuevo.'
}
