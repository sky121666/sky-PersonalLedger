import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { authApi } from '@/platform/session/api'
import { clearSetupToken } from '@/utils/setupAccess'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

export const useAuthStore = defineStore('auth', () => {
  const accessToken = ref<string | null>(null)
  const initialized = ref<boolean | null>(null)
  const sessionUnavailable = ref(false)
  let sessionBootstrapAttempted = false
  const sessionGeneration = ref(0)

  const isLoggedIn = computed(() => !!accessToken.value)

  async function checkAuth() {
    const generation = sessionGeneration.value
    let status
    try {
      status = await authApi.getStatus()
    } catch {
      if (generation !== sessionGeneration.value) return
      // 初始化只在后端明确返回 initialized=false 时触发。
      // 状态接口失败可能是后端未启动、网络异常或代理错误，不能误判为需要重新初始化。
      initialized.value = null
      sessionUnavailable.value = true
      return
    }
    if (generation !== sessionGeneration.value) return
    initialized.value = status.initialized
    if (!status.initialized) {
      clearSession()
    } else if (!accessToken.value && !sessionBootstrapAttempted) {
      sessionBootstrapAttempted = true
      // Recovery failure is surfaced on the login page; only explicit rejection
      // invalidates the session. The next user-initiated attempt may try again.
      try { await refresh(true) } catch { /* sessionUnavailable retains the retry state. */ }
    }
  }

  async function login(password: string) {
    const generation = ++sessionGeneration.value
    accessToken.value = null
    sessionUnavailable.value = false
    sessionBootstrapAttempted = true
    const result = await authApi.login(password)
    if (generation !== sessionGeneration.value) throw new Error('登录操作已失效')
    accessToken.value = result.access_token
    sessionBootstrapAttempted = true
    initialized.value = true
    return result
  }

  async function init(password: string) {
    const generation = ++sessionGeneration.value
    accessToken.value = null
    sessionUnavailable.value = false
    sessionBootstrapAttempted = true
    const result = await authApi.init(password)
    if (generation !== sessionGeneration.value) throw new Error('初始化操作已失效')
    accessToken.value = result.access_token
    sessionBootstrapAttempted = true
    initialized.value = true
    clearSetupToken()
    return result
  }

  async function refresh(silent = false, onExpired?: () => void) {
    const generation = sessionGeneration.value
    try {
      const result = await authApi.refresh(silent)
      if (generation !== sessionGeneration.value) return false
      accessToken.value = result.access_token
      sessionUnavailable.value = false
      return true
    } catch (error) {
      if (generation !== sessionGeneration.value) return false
      const status = (error as { status?: number } | null)?.status
      if (status !== 401 && status !== 403) {
        sessionUnavailable.value = true
        if (silent) sessionBootstrapAttempted = false
        throw new SessionUnavailableError(status)
      }
      clearSession()
      onExpired?.()
      return false
    }
  }

  function clearSession() {
    sessionGeneration.value += 1
    sessionBootstrapAttempted = true
    accessToken.value = null
    sessionUnavailable.value = false
  }

  function invalidateLedgerContext() {
    sessionGeneration.value += 1
  }

  async function logout() {
    // Cookie authentication lets logout revoke even an expired access session.
    // The API queue drains pending login/refresh cookie writes before revocation.
    let revocation: Promise<void> = Promise.resolve()
    try {
      revocation = authApi.logout()
    } finally {
      clearSession()
    }
    await revocation
  }

  return {
    accessToken,
    sessionGeneration,
    initialized,
    sessionUnavailable,
    isLoggedIn,
    checkAuth,
    login,
    init,
    refresh,
    clearSession,
    invalidateLedgerContext,
    logout
  }
})
