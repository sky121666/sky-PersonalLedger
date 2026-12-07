import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/modules/identity/pages/LoginPage.vue'),
      meta: { requiresAuth: false }
    },
    {
      path: '/setup',
      name: 'setup',
      component: () => import('@/modules/identity/pages/SetupPage.vue'),
      meta: { requiresAuth: false }
    },
    {
      path: '/',
      component: () => import('@/app/workspace/WorkspaceLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        { path: 'inventory', name: 'inventory', component: () => import('@/modules/inventory/pages/InventoryPage.vue') },
        {
          path: '',
          name: 'home',
          component: () => import('@/app/workspace/HomePage.vue')
        },
        {
          path: 'transactions',
          name: 'transactions',
          component: () => import('@/modules/transactions/TransactionsPage.vue')
        },
        {
          path: 'statistics',
          name: 'statistics',
          component: () => import('@/modules/statistics/pages/StatisticsPage.vue')
        },
        {
          path: 'settings',
          name: 'settings',
          component: () => import('@/modules/settings/pages/SettingsPage.vue')
        },
        {
          path: 'appearance',
          name: 'appearance',
          component: () => import('@/app/workspace/AppearancePage.vue')
        },
        {
          path: 'accounts',
          name: 'accounts',
          component: () => import('@/modules/accounts/pages/AccountsPage.vue')
        },
        {
          path: 'debt',
          name: 'debt',
          redirect: to => ({ path: '/reminders', query: to.query, hash: to.hash })
        },
        {
          path: 'categories',
          name: 'categories',
          component: () => import('@/modules/classification/pages/CategoryPage.vue')
        },
        {
          path: 'tags',
          name: 'tags',
          component: () => import('@/modules/classification/pages/TagPage.vue')
        },
        {
          path: 'templates',
          name: 'templates',
          component: () => import('@/modules/transactions/TemplatesPage.vue')
        },
        {
          path: 'budgets',
          name: 'budgets',
          component: () => import('@/modules/budgets/pages/BudgetPage.vue')
        },
        {
          path: 'reminders',
          name: 'reminders',
          component: () => import('@/modules/liabilities/pages/DebtManagementPage.vue')
        },
        {
          path: 'lendings',
          name: 'lendings',
          component: () => import('@/modules/liabilities/pages/LendingPage.vue')
        },
        {
          path: 'report',
          name: 'report',
          component: () => import('@/modules/statistics/pages/ReportPage.vue')
        },
        {
          path: 'family',
          name: 'family',
          component: () => import('@/modules/family/pages/FamilyPage.vue')
        },
        {
          path: 'ai/settings',
          name: 'ai-settings',
          component: () => import('@/modules/ai/pages/AISettingsPage.vue')
        },
        {
          path: 'ai',
          name: 'ai',
          component: () => import('@/modules/ai/pages/AIPage.vue')
        },
        {
          path: 'account-logs',
          name: 'account-logs',
          component: () => import('@/modules/accounts/pages/AccountLogPage.vue')
        },
        {
          path: 'account-logs/:id',
          name: 'account-log-detail',
          component: () => import('@/modules/accounts/pages/AccountLogPage.vue')
        }
      ]
    }
  ]
})

router.beforeEach(async (to) => {
  const authStore = useAuthStore()

  if (authStore.initialized === null && !(to.path === '/login' && authStore.sessionUnavailable)) {
    await authStore.checkAuth()
  }

  if (authStore.initialized === false) {
    authStore.clearSession()
    return to.path === '/setup' ? true : '/setup'
  }

  if (to.path === '/setup') {
    return authStore.isLoggedIn ? '/' : '/login'
  }

  if (to.meta.requiresAuth && !authStore.isLoggedIn) {
    return authStore.sessionUnavailable
      ? { path: '/login', query: { retry: to.fullPath } }
      : '/login'
  }
  if (to.path === '/login' && authStore.isLoggedIn) {
    return '/'
  }

  return true
})

export default router
