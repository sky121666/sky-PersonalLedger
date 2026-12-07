import { defineAsyncComponent } from 'vue'

export * from './debtApi'
export * from './reminderApi'
export * from './lendingApi'
export { liabilityQueries, useReminderReads, useLendingReads } from './queries'
export { debtCommands, reminderCommands, lendingCommands, type ReminderRepaymentPayload } from './commands'
export { useDebtWorkspace } from './workspace'
export { useLendingCreationWrite } from './lendingCreation'
export { createDebtJournal, isDebtWriteRejection, type PendingDebtWrite } from './debtWriteJournal'
export {
  readPendingRepayment, createPendingRepayment, startPendingRepaymentAttempt, assertPendingRepaymentOwner,
  clearPendingRepayment, isDefinitiveRepaymentRejection, pendingRepaymentMessage, type PendingRepayment,
} from './pendingRepayment'
export const DebtManagementPage = defineAsyncComponent(() => import('./pages/DebtManagementPage.vue'))
export const DebtPage = defineAsyncComponent(() => import('./pages/DebtPage.vue'))
export const ReminderPage = defineAsyncComponent(() => import('./pages/ReminderPage.vue'))
export const LendingPage = defineAsyncComponent(() => import('./pages/LendingPage.vue'))
