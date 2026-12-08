export function formatRussianDateTime(value: string | null | undefined) {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!match) return null

  const [, year, month, day, hour, minute] = match
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  if (
    date.getUTCFullYear() !== Number(year)
    || date.getUTCMonth() !== Number(month) - 1
    || date.getUTCDate() !== Number(day)
    || Number(hour) > 23
    || Number(minute) > 59
  ) return null

  return { time: `${hour}:${minute}`, date: `${day}.${month}.${year}` }
}

export function formatRussianDate(value: string | null | undefined) {
  return formatRussianDateTime(value)?.date ?? null
}
