import type { ComputedRef, InjectionKey } from 'vue'
import { continuityName } from '@/design-system/continuity'
import type { WidgetInstance } from './model'

export const homeWidgetContinuityKey: InjectionKey<ComputedRef<string | undefined>> = Symbol('home-widget-continuity')

/** One stable target name per home destination, used only while its card starts navigation. */
export function homeWidgetContinuity(instance: WidgetInstance): string | undefined {
  if (instance.kind === 'account') {
    return instance.config.accountId ? continuityName('account-log', instance.config.accountId) : undefined
  }
  const destinations: Partial<Record<WidgetInstance['kind'], string>> = {
    netAssets: 'accounts',
    accounts: 'accounts',
    monthlyFlow: 'statistics',
    spending: 'statistics',
    budget: 'budget',
    reminders: 'reminders',
    transactions: 'transactions',
    calendar: 'transactions',
    lending: 'lending',
    family: 'family',
    inventory: 'inventory',
    ai: 'ai',
  }
  const destination = destinations[instance.kind]
  return destination ? continuityName('page', destination) : undefined
}
