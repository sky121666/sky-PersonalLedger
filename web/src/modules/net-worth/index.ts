export * from './api'
export { netWorthKeys, netWorthQueries } from './queries'
export { confirmNetWorthDecision } from './commands'
export const NetWorthPanel = defineAsyncComponent(() => import('./NetWorthPanel.vue'))
export const NetWorthReviewDialog = defineAsyncComponent(() => import('./NetWorthReviewDialog.vue'))
import { defineAsyncComponent } from 'vue'

