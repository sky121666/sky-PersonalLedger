import type { Reminder } from './reminderApi'

type Source = Pick<Reminder, 'id' | 'payment_day' | 'advance_days' | 'is_enabled' | 'current_balance' | 'paid_off_at' | 'start_date' | 'target_date'>
const pad = (n: number) => String(n).padStart(2, '0')
const dateLabel = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function boundary(value: string) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(value)
  if (!match) return null
  const d = new Date(match[1] + 'T09:00:00')
  return dateLabel(d) === match[1] ? d : null
}

export function calendarPreview(r: Source, now = new Date()) {
  const { payment_day: day, advance_days: advance } = r
  if (r.is_enabled !== true || r.paid_off_at != null || typeof r.id !== 'string' || !r.id.trim() ||
    (r.current_balance != null && !(Number.isFinite(r.current_balance) && r.current_balance > 0)) ||
    !Number.isInteger(day) || day < 1 || day > 31 ||
    !Number.isInteger(advance) || advance < 0 || advance > 365) return null
  const start = r.start_date == null ? now : boundary(r.start_date)
  const end = r.target_date == null ? undefined : boundary(r.target_date)
  if (!start || end === null) return null
  const base = start > now ? start : now
  const monthly = (month: number) => new Date(base.getFullYear(), month,
    Math.min(day, new Date(base.getFullYear(), month + 1, 0).getDate()), 9)
  let due = monthly(base.getMonth())
  if (dateLabel(due) < dateLabel(base)) due = monthly(base.getMonth() + 1)
  if (dateLabel(due) <= dateLabel(now) || (end && due > end)) return null
  const alarm = new Date(due.getFullYear(), due.getMonth(), due.getDate() - advance, 9)
  const days = alarm > now ? advance : 0
  return { date: dateLabel(due), alarm: dateLabel(days ? alarm : due), days }
}

type Preview = NonNullable<ReturnType<typeof calendarPreview>>

// FNV-1a 128 is only an occurrence identifier. Keep identical output on
// mobile and LAN HTTP where SubtleCrypto may be unavailable.
function fingerprint(key: string) {
  const bytes = new TextEncoder().encode(key)
  let hash = 0x6c62272e07bb014262b821756295c58dn
  for (const b of bytes) hash = BigInt.asUintN(128, (hash ^ BigInt(b)) * 0x1000000000000000000013bn)
  return hash.toString(16).padStart(32, '0')
}

export function calendarFile(id: string, preview: Preview, now = new Date()) {
  const date = preview.date.replace(/-/g, '')
  const uid = fingerprint(`reminder:${id}:${date}`)
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
  // RFC 5545 floating wall time follows the importing calendar's local zone.
  const content = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PersonalLedger//Reminders//ZH',
    'BEGIN:VEVENT', `UID:${uid}@reminders.personal-ledger.invalid`, `DTSTAMP:${stamp}`,
    `DTSTART:${date}T090000`, 'DURATION:PT15M', 'SUMMARY:到期提醒', 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:到期提醒',
    preview.days ? `TRIGGER:-P${preview.days}D` : 'TRIGGER:PT0S',
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
  return { name: `reminder-${date}.ics`, content }
}

export function downloadCalendar(file: ReturnType<typeof calendarFile>) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([file.content], { type: 'text/calendar;charset=utf-8' }))
  try {
    a.href = url
    a.download = file.name
    document.body.append(a)
    a.click()
  } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
