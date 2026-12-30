import { z } from 'zod'
import type { ServiceWarrantyPolicy } from '@prisma/client'
import { AppError } from '../../lib/errors'
import { addWarrantyMonths } from './certificate.service'

const civilDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Costa_Rica' })
const day = 86400000
export const policyLabels = { HARDWARE_MAINTENANCE: 'Hardware y mantenimiento', SOFTWARE_AFFINE: 'Software y afines' }
const calendarSchema = z.object({
  reference: z.string().trim().min(1).max(100),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  holidays: z.array(z.iso.date()).max(2000),
  validFrom: z.iso.date(),
  validThrough: z.iso.date(),
}).strict().refine(calendar => calendar.validFrom <= calendar.validThrough)
type Calendar = z.infer<typeof calendarSchema>

export function addBusinessDays(start: Date, count: number, calendar: Calendar) {
  const weekdays = new Set(calendar.weekdays)
  const holidays = new Set(calendar.holidays)
  let current = new Date(start)
  while (count > 0) {
    current = new Date(current.getTime() + day)
    const date = civilDate.format(current)
    if (date > calendar.validThrough) throw new AppError(422, 'El calendario de garantía no cubre el vencimiento calculado')
    if (date >= calendar.validFrom && weekdays.has(new Date(date + 'T00:00:00Z').getUTCDay()) && !holidays.has(date)) count--
  }
  return current
}

function testCalendar(start: Date): Calendar {
  let raw: unknown
  try { raw = JSON.parse(process.env.CTLAB_SYNTHETIC_WARRANTY_CALENDAR ?? 'null') }
  catch { throw new AppError(422, 'La configuración sintética del calendario no es válida') }
  const result = calendarSchema.safeParse(raw)
  if (process.env.ISOLATED_DATABASE_TEST !== '1' || process.env.NODE_ENV !== 'test' ||
      !result.success || civilDate.format(start) < result.data.validFrom || civilDate.format(start) > result.data.validThrough) {
    throw new AppError(422, 'Falta un calendario aplicable para calcular los días hábiles')
  }
  return result.data
}

export function serviceCoverage(policy: ServiceWarrantyPolicy, handedOverAt: Date) {
  if (policy === 'HARDWARE_MAINTENANCE') {
    return { policy, startsAt: handedOverAt, expiresAt: addWarrantyMonths(handedOverAt, 3),
      policySnapshot: { rule: 'RN-09', duration: 3, unit: 'calendar-months' as const } }
  }
  const calendar = testCalendar(handedOverAt)
  const expiresAt = addBusinessDays(handedOverAt, 30, calendar)
  return {
    policy, startsAt: handedOverAt, expiresAt,
    policySnapshot: { rule: 'RN-09', duration: 30, unit: 'business-days' as const, testCalendar: calendar },
  }
}
