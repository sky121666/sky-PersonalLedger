import { nextTick, ref } from 'vue'

export function useLiabilityForm(formId: string) {
  const errors = ref<Record<string, string>>({})
  let composing = false
  const errorId = (name: string) => `${formId}-${name}-error`
  function field(name: string) {
    return {
      'aria-invalid': errors.value[name] ? true : undefined,
      'aria-describedby': errors.value[name] ? errorId(name) : undefined,
    }
  }
  function reset() { errors.value = {}; composing = false }
  function clearError(event: Event) {
    const name = (event.target as HTMLInputElement).name
    if (name && errors.value[name]) {
      const remaining = { ...errors.value }
      delete remaining[name]
      errors.value = remaining
    }
  }
  function validate(issues: Record<string, string | undefined>) {
    if (composing) return false
    errors.value = Object.fromEntries(Object.entries(issues).filter((entry): entry is [string, string] => !!entry[1]))
    const first = Object.keys(errors.value)[0]
    if (!first) return true
    const invalid = errors.value
    void nextTick(() => {
      if (errors.value === invalid) document.getElementById(formId)?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
    })
    return false
  }
  function guardEnter(event: KeyboardEvent) {
    if (event.key === 'Enter' && (composing || event.isComposing || event.keyCode === 229)) event.preventDefault()
  }
  return {
    errors, errorId, field, reset, clearError, validate, guardEnter,
    isComposing: () => composing,
    compositionStart: () => { composing = true },
    compositionEnd: () => { composing = false },
  }
}

export function moneyError(value: unknown, label: string, optional = false, positive = false) {
  if (value === '' || value === undefined || value === null) return optional ? undefined : `请输入${label}`
  const amount = Number(value)
  const cents = amount * 100
  if (!Number.isFinite(amount) || amount < 0 || positive && amount === 0) return `${label}须为${positive ? '大于零' : '不小于零'}的金额`
  if (!Number.isSafeInteger(Math.round(cents)) || Math.abs(cents - Math.round(cents)) > 0.000001) return `${label}最多保留两位小数，且须在可保存范围内`
}

export function dateError(value: unknown, label: string, optional = false) {
  if (!value) return optional ? undefined : `请选择${label}`
  if (typeof value !== 'string' || !Number.isFinite(new Date(value).getTime())) return `请选择有效的${label}`
}

export function integerError(value: unknown, label: string, minimum: number, maximum: number, optional = false) {
  if (value === '' || value === undefined || value === null) return optional ? undefined : `请输入${label}`
  const number = Number(value)
  if (!Number.isInteger(number) || number < minimum || number > maximum) return `${label}须为 ${minimum} 到 ${maximum} 的整数`
}
