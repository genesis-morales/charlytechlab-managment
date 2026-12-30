const commercialOffset = new Intl.DateTimeFormat('en', {
  timeZone: 'America/Costa_Rica',
  timeZoneName: 'longOffset',
})

export function quoteDeadline(value: string): Date {
  if (value.length !== 10) return new Date(value)

  const localEnd = `${value}T23:59:59.999`
  const offset = commercialOffset.formatToParts(new Date(`${localEnd}Z`))
    .find(part => part.type === 'timeZoneName')?.value
  if (!offset?.startsWith('GMT')) throw new Error('No se pudo determinar la hora comercial de Costa Rica')
  return new Date(localEnd + (offset.slice(3) || 'Z'))
}

export function isQuoteValidAt(deadline: Date | null, now = new Date()): boolean {
  return !deadline || now <= deadline
}
