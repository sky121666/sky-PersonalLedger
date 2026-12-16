<script setup lang="ts">
import {
  uiControlBounds,
  uiFinanceIconButton,
  uiMutedCaption,
  uiFinanceMuted,
  uiMediumText,
  uiPrimarySubmit,
  uiQuietHint,
  uiQuietCaptionBelow,
  uiQuietText,
  uiCyanButton,
  uiLoadingSpinner,
  uiCenteredHint,
  uiErrorText,
  uiMutedButton,
  uiCaptionHint,
  uiRowBetween,
  uiFieldLabel,
  uiTwoColumnGrid,
  uiBoldCaption,
  uiBodyText,
  uiMutedBody,
  uiWarningText,
  uiRowGap2,
  uiSmallFieldLabel,
  uiMediumBody,
  uiPlainInput,
  uiFinanceButton,
  uiFinanceDangerButton
} from '@/design-system/uiClasses'
import { inputMutedClass, inputStrongClass, buttonWideClass, captionInlineClass, switchThumbClass, captionSimpleClass, fieldsetClass, toggleClass } from '@/design-system/formStyles'
import LedgerBookmarks from '../LedgerBookmarks.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { optionIndex } from '@/design-system/components/optionNavigation'
import FinancePage from '@/design-system/components/FinancePage.vue'
import { ref, shallowRef, computed, onMounted, onBeforeUnmount, watch, defineAsyncComponent } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { authApi, useIdentityCommands, useIdentityReads, type APIToken, type APITokenScope } from '@/modules/identity/index'
import { toast } from '@/composables/useToast'
import { version as appVersion } from '../../../../package.json'
import {
  Lock, Upload, Download, Info, ChevronRight,
  User, Shield, Check, LogOut, Wallet, Moon, HardDrive, Bell,
  FolderOpen, Copy, RefreshCw, Clock, Key, Trash2, Plus, Smartphone
} from '@lucide/vue'
import type { UpdateNotificationParams } from '../notificationApi'
import { accountQueries } from '@/modules/accounts/index'
import { OfflineEntrySettings } from '@/modules/transactions'
import { supportsOfflineEntry } from '@/offlineEntry'
import { useQuery } from '@tanstack/vue-query'
import { useSettingsCommands } from '../commands'
import { useSettingsReads, useSettingsStatistics } from '../queries'
import { restoreIndicator } from '../restoreSession'
import {
  type TransactionImportPreview,
  type BillResult,
  BillReconciliation,
  useDataToolsReads,
  useDataToolsCommands,
  type AutoBackupSettings
} from '@/modules/data-tools/index'
import dayjs from 'dayjs'
import { createRequestGeneration } from '@/utils/requestGeneration'

const RestoreBackupDialog = defineAsyncComponent(() => import('../RestoreBackupDialog.vue'))

const router = useRouter()
const authStore = useAuthStore()
const identityReads = useIdentityReads()
const identityCommands = useIdentityCommands()
const settingsReads = useSettingsReads()
const settingsCommands = useSettingsCommands()
const dataToolsReads = useDataToolsReads()
const { imports: transactionImportApi, backup: backupApi } = useDataToolsCommands()
let disposed = false
function isCurrentRead(owner: typeof identityReads.identity.value) {
  return !disposed && owner === identityReads.identity.value
}
const statistics = useSettingsStatistics()
const userStats = computed(() => ({
  totalTransactions: statistics.totalTransactions.value,
  accountCount: statistics.accountCount.value,
}))

onMounted(identityReads.enableProfileSubscription)
onBeforeUnmount(() => { disposed = true; transactionImportRequests.begin(); clearTimeout(importExpiryTimer) })

function navigateTo(name: string) {
  router.push({ name })
}

// Modal States
const showLogoutModal = ref(false)
const showAboutModal = ref(false)
const showPasswordModal = ref(false)
const showRestoreModal = ref(false)
const restoreStatus = ref('')
function updateRestoreStatus() {
  const { userId, apiBase } = identityReads.identity.value
  restoreStatus.value = userId === null ? '' : restoreIndicator(`${apiBase}:${userId}`)
}
watch([identityReads.identity, showRestoreModal], updateRestoreStatus, { immediate: true, flush: 'sync' })
onMounted(() => window.addEventListener('storage', updateRestoreStatus))
onBeforeUnmount(() => window.removeEventListener('storage', updateRestoreStatus))
const showTransactionImportModal = ref(false)
const showSecurityModal = ref(false)
const showProfileModal = ref(false)
const showAutoBackupModal = ref(false)
const settingsTrigger = ref<HTMLElement | null>(null)
const nestedTrigger = ref<HTMLElement | null>(null)
const transactionFileInput = ref<HTMLInputElement | null>(null)
const avatarFileInput = ref<HTMLInputElement | null>(null)
const profileFormElement = ref<HTMLFormElement | null>(null)
const passwordFormElement = ref<HTMLFormElement | null>(null)
const profileComposing = ref(false)
const passwordComposing = ref(false)
const profileBaseline = ref<string | null>(null)
const notificationBaseline = ref<string | null>(null)
const autoBackupBaseline = ref<string | null>(null)
type SettingsDraft = 'profile' | 'notification' | 'backup'
const draftToDiscard = ref<SettingsDraft | null>(null)

function requestSettingsClose(draft: SettingsDraft) {
  const state = {
    profile: { busy: profileLoading.value || avatarUploading.value, form: profileForm.value, baseline: profileBaseline.value, modal: showProfileModal },
    notification: { busy: notificationLoading.value || !!testingChannel.value, form: notificationForm.value, baseline: notificationBaseline.value, modal: showNotificationModal },
    backup: { busy: autoBackupLoading.value, form: autoBackupForm.value, baseline: autoBackupBaseline.value, modal: showAutoBackupModal },
  }[draft]
  if (state.busy) return
  if (state.baseline !== null && JSON.stringify(state.form) !== state.baseline) draftToDiscard.value = draft
  else state.modal.value = false
}

function discardSettingsDraft() {
  if (draftToDiscard.value === 'profile') showProfileModal.value = false
  if (draftToDiscard.value === 'notification') {
    clearNotificationCredentialInputs()
    showNotificationModal.value = false
  }
  if (draftToDiscard.value === 'backup') showAutoBackupModal.value = false
  draftToDiscard.value = null
}

function guardComposingSubmit(event: KeyboardEvent, composing: boolean) {
  if (event.isComposing || composing || event.keyCode === 229) event.preventDefault()
}

async function submitProfile() {
  if (profileComposing.value || !validateSettingsForm(profileFormElement.value)) return
  await saveProfile()
}

function validateSettingsForm(form: HTMLFormElement | null) {
  if (!form) return false
  if (form.reportValidity()) return true
  const invalid = Array.from(form.elements).find((control): control is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
    (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) && !control.validity.valid)
  invalid?.focus()
  return false
}

async function submitPassword() {
  if (passwordComposing.value) return
  const confirmation = passwordFormElement.value?.elements.namedItem('passwordForm-confirmPassword') as HTMLInputElement | null
  confirmation?.setCustomValidity(passwordForm.value.newPassword === passwordForm.value.confirmPassword ? '' : '两次密码不一致')
  if (!validateSettingsForm(passwordFormElement.value)) return
  await handleChangePassword()
}
function captureSettingsTrigger(event: MouseEvent) {
  if (event.target instanceof Element) settingsTrigger.value = event.target.closest<HTMLElement>('button, a')
}
function captureNestedTrigger(event: MouseEvent) {
  if (event.target instanceof Element) nestedTrigger.value = event.target.closest<HTMLElement>('button, a')
}
function openLogoutModal() { showLogoutModal.value = true }
function closeLogoutModal() { showLogoutModal.value = false }

// Auto backup form
const autoBackupForm = ref<AutoBackupSettings>({
  enabled: false,
  frequency: 'daily',
  hour: 3,
  max_backups: 10
})
const autoBackupLoading = ref(false)
const autoBackupReady = ref(false)
const autoBackupError = ref('')
const autoBackupFilesLoading = ref(false)
const autoBackupFilesError = ref('')
const autoBackupFiles = ref<{filename: string, size: number, created_at: string}[]>([])

// Profile form
const profileForm = ref({
  nickname: '',
  email: '',
  avatar: '',
  bio: ''
})
const profileLoading = ref(false)
const profileReady = ref(false)
const profileReadError = ref('')
const profileError = computed(() => profileReadError.value || identityReads.profileState.error.value?.message || '')
const currentProfile = computed(() => identityReads.identity.value.userId === null ? undefined : identityReads.profileState.data.value)
const avatarUploading = ref(false)
const profileOwner = shallowRef<typeof identityReads.identity.value | null>(null)
const canSaveProfile = computed(() => showProfileModal.value && profileOwner.value !== null && isCurrentRead(profileOwner.value)
  && profileReady.value && !profileError.value && !profileLoading.value && !avatarUploading.value
  && identityReads.profileState.isSuccess.value && !identityReads.profileState.isFetching.value)

// Security entry path
const entryPathEnabled = ref(false)
const entryPath = ref('')
const entryPathLoading = ref(false)
const entryPathReady = ref(false)
const entryPathError = ref('')
const savedEntryPath = ref('')
const entryPathIsDraft = computed(() => entryPath.value !== savedEntryPath.value)
const entryFullUrl = computed(() => window.location.origin + entryPath.value)
const manualCopyText = ref('')

// API Token
const showApiTokenModal = ref(false)
const apiTokens = ref<APIToken[]>([])
const apiTokenLoading = ref(false)
const apiTokenReadError = ref('')
const apiTokenError = computed(() => apiTokenReadError.value || identityReads.tokenState.error.value?.message || '')
const tokenToRevoke = ref<APIToken | null>(null)
const newTokenName = ref('')
const newTokenExpiry = ref(90)
const apiTokenScopeOptions: Array<{
  value: APITokenScope
  label: string
  description: string
}> = [
  { value: 'ledger:read', label: '读取账本', description: '查看账户、交易与分类' },
  { value: 'ledger:write', label: '修改账本', description: '新增、编辑与删除账本数据' },
  { value: 'report:read', label: '查看报表', description: '读取统计与导出结果' },
  { value: 'upload:read', label: '下载附件', description: '读取头像与交易附件' },
  { value: 'upload:write', label: '管理附件', description: '上传或删除附件' }
]
const defaultApiTokenScopes: APITokenScope[] = [
  'ledger:read',
  'ledger:write',
  'report:read'
]
const newTokenScopes = ref<APITokenScope[]>([...defaultApiTokenScopes])
const createdToken = ref<string | null>(null)
const createdTokenScopes = ref<APITokenScope[]>([])

// Password form
const passwordForm = ref({
  oldPassword: '',
  newPassword: '',
  confirmPassword: ''
})
const passwordLoading = ref(false)
const passwordError = ref('')
const passwordSuccess = ref(false)
watch(() => [passwordForm.value.newPassword, passwordForm.value.confirmPassword], () => {
  const confirmation = passwordFormElement.value?.elements.namedItem('passwordForm-confirmPassword') as HTMLInputElement | null
  confirmation?.setCustomValidity('')
})

// Backup & Restore
const backupLoading = ref(false)
const transactionImportFile = ref<File | null>(null)
const reconciling = ref(false)
const billPreviewTitle = ref<HTMLElement>()
watch(reconciling, active => {
  if (!active) billPreviewTitle.value?.focus()
}, { flush: 'post' })
const transactionImportPreview = ref<BillResult | null>(null)
const hasBillDecisions = computed(() => {
  const preview = transactionImportPreview.value
  return preview && billChannel(preview.format) && (preview.linked_rows || preview.skipped_rows)
})
watch([showTransactionImportModal, transactionImportPreview], () => { reconciling.value = false }, { flush: 'sync' })
const transactionImportHistory = ref<TransactionImportPreview[]>([])
const billMode = ref(false)
const billAccountId = ref('')
const billAccounts = useQuery(computed(() => {
  const query = accountQueries.list(identityReads.identity.value)
  return { ...query, enabled: !!query.enabled && showTransactionImportModal.value && billMode.value }
}))
const activeBillAccounts = computed(() => billAccounts.data.value?.list.filter(account => !account.is_archived) ?? [])
const billTarget = computed(() => activeBillAccounts.value.find(account => account.id === billAccountId.value))
function billChannel(format: string) {
  return format === 'wechat' ? '微信支付' : format === 'alipay' ? '支付宝' : ''
}
function changeImportMode(external: boolean) {
  if (transactionImportWriting.value) return
  transactionImportRequests.begin()
  transactionImportLoading.value = false
  transactionImportFile.value = null
  transactionImportPreview.value = null
  billMode.value = external
  billAccountId.value = ''
}
const transactionImportLoading = ref(false)
const transactionImportWriting = ref(false)
const transactionImportRequests = createRequestGeneration()
const importNow = ref(Date.now())
let importExpiryTimer: ReturnType<typeof setTimeout> | undefined
const importDeadline = computed(() => {
  const deadline = Date.parse(transactionImportPreview.value?.expires_at || '')
  return Number.isFinite(deadline) ? deadline : null
})
const importExpired = computed(() => importDeadline.value !== null && importDeadline.value <= importNow.value)
const transactionImportCanRollback = computed(() => transactionImportPreview.value?.status === 'committed'
  && transactionImportPreview.value.created_rows > 0
  && importDeadline.value !== null && !importExpired.value)
function refreshImportExpiry() {
  clearTimeout(importExpiryTimer)
  importNow.value = Date.now()
  if (showTransactionImportModal.value && transactionImportPreview.value?.status === 'committed'
    && importDeadline.value !== null && importDeadline.value > importNow.value) {
    importExpiryTimer = setTimeout(refreshImportExpiry, Math.min(importDeadline.value - importNow.value + 1, 2_147_483_647))
  }
}
watch([showTransactionImportModal, () => transactionImportPreview.value?.expires_at, () => transactionImportPreview.value?.status], refreshImportExpiry)
const transactionImportOtherHistory = computed(() =>
  transactionImportHistory.value.filter(
    item => item.id !== transactionImportPreview.value?.id
  )
)
const transactionImportCanCommit = computed(() => {
  const preview = transactionImportPreview.value
  return Boolean(
    preview &&
    (preview.status === 'previewed' || preview.status === 'validated') &&
    preview.id && preview.invalid_rows === 0 && preview.valid_rows > preview.duplicate_rows &&
    (billChannel(preview.format) ? preview.rows.some(row => row.account) : ['csv', 'json'].includes(preview.format))
  )
})

// Notification settings
const showNotificationModal = ref(false)
const notificationLoading = ref(false)
const notificationReady = ref(false)
const notificationError = ref('')
const notificationForm = ref({
  enabled: false,
  wecom_enabled: false,
  wecom_webhook: '',
  dingtalk_enabled: false,
  dingtalk_webhook: '',
  dingtalk_secret: '',
  email_enabled: false,
  smtp_host: '',
  smtp_port: 587,
  smtp_user: '',
  smtp_password: '',
  smtp_from: '',
  email_to: '',
  webhook_enabled: false,
  webhook_url: '',
  webhook_secret: '',
  notify_payment_due: true,
  notify_budget_alert: true,
  notify_lending_due: true,
  notify_inventory_expiry: true,
  notify_annual_report: true,
  advance_days: 3
})
const activeNotifyTab = ref<'wecom' | 'dingtalk' | 'email' | 'webhook'>('wecom')
const testingChannel = ref<string | null>(null)
const notifyChannels = [
  { value: 'wecom', label: '企业微信' }, { value: 'dingtalk', label: '钉钉' },
  { value: 'email', label: '邮箱' }, { value: 'webhook', label: 'Webhook' },
] as const
const backupFrequencies = [{ value: 'daily', label: '每天' }, { value: 'weekly', label: '每周' }, { value: 'monthly', label: '每月' }] as const
function moveSettingSegment(event: KeyboardEvent, index: number, target: 'notification' | 'backup') {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const options = target === 'notification' ? notifyChannels : backupFrequencies
  const next = optionIndex(event.key, index, options.length)
  if (next === undefined) return
  event.preventDefault()
  if (target === 'notification') {
    if (notificationLoading.value || testingChannel.value) return
    activeNotifyTab.value = notifyChannels[next]!.value
  } else {
    if (autoBackupLoading.value) return
    autoBackupForm.value.frequency = backupFrequencies[next]!.value
  }
  const button = event.currentTarget as HTMLButtonElement
  button.closest('[role="group"]')?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus()
}

const menuGroups = [
  {
    title: '系统与安全',
    items: [
      { icon: Moon, label: '外观设置', desc: '主题、首页与导航', action: () => navigateTo('appearance'), tone: 'primary' },
      { icon: Bell, label: '通知设置', desc: '消息提醒配置', action: openNotificationModal, tone: 'warning' },
      { icon: Lock, label: '修改密码', desc: '更新登录密码', action: openPasswordModal, tone: 'success' },
      { icon: Shield, label: '安全入口', desc: '防止暴力破解', action: openSecurityModal, tone: 'warning' },
      { icon: Smartphone, label: 'API Token', desc: 'App/API 访问令牌', action: openApiTokenModal, tone: 'accent' }
    ]
  },
  {
    title: '数据管理',
    items: [
      { icon: HardDrive, label: '数据备份', desc: '账本与附件备份', action: handleBackup, tone: 'primary' },
      { icon: Download, restore: true, label: '恢复备份', desc: '导入数据文件', action: () => showRestoreModal.value = true, tone: 'accent' },
      { icon: Upload, label: '交易导入', desc: '微信支付、支付宝、CSV / JSON', action: openTransactionImport, tone: 'accent' },
      { icon: Clock, label: '自动备份', desc: '定时自动备份数据', action: openAutoBackupModal, tone: 'success' },
    ]
  },
  {
    title: '关于',
    items: [
      { icon: Info, label: '关于应用', desc: `版本 v${appVersion}`, action: () => { showAboutModal.value = true }, tone: 'neutral' }
    ]
  }
]

async function handleLogout() {
  showLogoutModal.value = false
  try {
    await authStore.logout()
  } catch {
    toast.warning('本地已退出，但服务端会话撤销失败')
  } finally {
    await router.replace('/login')
  }
}

// Profile functions
async function openProfileModal() {
  profileReady.value = false
  profileOwner.value = null
  profileBaseline.value = null
  profileComposing.value = false
  profileForm.value = { nickname: '', email: '', avatar: '', bio: '' }
  showProfileModal.value = true
  await loadProfile()
}

async function loadProfile() {
  if (profileLoading.value || identityReads.identity.value.userId === null) return
  const owner = identityReads.identity.value
  const preserveDraft = profileReady.value
  profileLoading.value = true
  profileReadError.value = ''
  try {
    const profile = await identityReads.profile()
    if (!isCurrentRead(owner) || !showProfileModal.value) return
    if (!preserveDraft) {
      profileForm.value = {
        nickname: profile.nickname || '',
        email: profile.email || '',
        avatar: profile.avatar || '',
        bio: profile.bio || ''
      }
      profileBaseline.value = JSON.stringify(profileForm.value)
    }
    profileOwner.value = owner
    profileReady.value = true
  } catch (e: any) {
    if (isCurrentRead(owner)) profileReadError.value = e.message || '读取个人信息失败'
  } finally {
    if (isCurrentRead(owner)) profileLoading.value = false
  }
}

async function saveProfile() {
  if (!canSaveProfile.value) return
  const owner = identityReads.identity.value
  profileLoading.value = true
  try {
    await identityCommands.updateProfile({ ...profileForm.value })
    if (!isCurrentRead(owner)) return
    toast.success('保存成功')
    profileBaseline.value = JSON.stringify(profileForm.value)
    showProfileModal.value = false
  } catch (e: any) {
    if (isCurrentRead(owner)) toast.error(e.message || '保存失败')
  } finally {
    if (isCurrentRead(owner)) profileLoading.value = false
  }
}

async function handleAvatarUpload(e: Event) {
  if (!canSaveProfile.value) return
  const owner = identityReads.identity.value
  const target = e.target as HTMLInputElement
  if (!target.files || !target.files[0]) return
  
  const file = target.files[0]
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  const allowedAvatarTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
  const allowedAvatarExtensions = new Set(['jpg', 'jpeg', 'png', 'webp'])
  if (!allowedAvatarTypes.has(file.type.toLowerCase()) || !allowedAvatarExtensions.has(extension)) {
    toast.error('头像仅支持 JPEG、PNG 或 WebP')
    target.value = ''
    return
  }
  
  avatarUploading.value = true
  try {
    const result = await identityCommands.uploadAvatar(file)
    if (!isCurrentRead(owner)) return
    profileForm.value.avatar = result.url
    toast.success('头像上传成功')
  } catch (e: any) {
    if (isCurrentRead(owner)) toast.error(e.message || '上传失败')
  } finally {
    if (isCurrentRead(owner)) avatarUploading.value = false
    target.value = ''
  }
}

// Security entry path functions
async function openSecurityModal() {
  const owner = identityReads.identity.value
  if (owner.userId === null) return
  showSecurityModal.value = true
  if (entryPathLoading.value) return
  entryPathLoading.value = true
  entryPathReady.value = false
  entryPathError.value = ''
  try {
    const res = await settingsReads.entryPath()
    if (!isCurrentRead(owner)) return
    entryPath.value = res.entry_path
    entryPathEnabled.value = res.enabled
    savedEntryPath.value = res.entry_path
    entryPathReady.value = true
  } catch (e: any) {
    if (isCurrentRead(owner)) entryPathError.value = e.message || '读取安全入口失败'
  } finally {
    if (isCurrentRead(owner)) entryPathLoading.value = false
  }
}

async function saveEntryPath() {
  if (!entryPathReady.value || entryPathLoading.value) return
  entryPathLoading.value = true
  try {
    const res = await settingsCommands.setEntryPath(entryPath.value)
    entryPath.value = res.entry_path
    entryPathEnabled.value = res.enabled
    savedEntryPath.value = res.entry_path
    toast.success('入口路径已更新')
    if (res.entry_path) {
      toast.info(`新入口: ${window.location.origin}${res.entry_path}`)
    }
  } catch (e: any) {
    toast.error(e.message || '保存失败')
  } finally {
    entryPathLoading.value = false
  }
}

async function generateEntryPath() {
  if (!entryPathReady.value || entryPathLoading.value) return
  entryPathLoading.value = true
  try {
    const res = await settingsCommands.draftEntryPath()
    entryPath.value = res.entry_path
    toast.info('已生成随机路径，保存后生效')
  } catch (e) {
    toast.error('生成失败')
  } finally {
    entryPathLoading.value = false
  }
}

async function disableEntryPath() {
  if (!entryPathReady.value || entryPathLoading.value) return
  entryPathLoading.value = true
  try {
    await settingsCommands.disableEntryPath()
    entryPath.value = ''
    entryPathEnabled.value = false
    savedEntryPath.value = ''
    toast.success('安全入口已禁用')
  } catch (e) {
    toast.error('禁用失败')
  } finally {
    entryPathLoading.value = false
  }
}

async function copyEntryUrl() {
  const url = window.location.origin + entryPath.value
  await copyText(url)
}

// API Token functions
async function openApiTokenModal() {
  showApiTokenModal.value = true
  createdToken.value = null
  createdTokenScopes.value = []
  newTokenName.value = ''
  newTokenExpiry.value = 90
  newTokenScopes.value = [...defaultApiTokenScopes]
  await loadApiTokens()
}

async function loadApiTokens() {
  const owner = identityReads.identity.value
  if (owner.userId === null) return
  apiTokenLoading.value = true
  apiTokenReadError.value = ''
  try {
    const res = await identityReads.tokens()
    if (!isCurrentRead(owner)) return
    apiTokens.value = res.list || []
  } catch (e: any) {
    if (isCurrentRead(owner)) apiTokenReadError.value = e.message || '暂时无法连接服务'
  } finally {
    if (isCurrentRead(owner)) apiTokenLoading.value = false
  }
}

async function createApiToken() {
  if (!newTokenName.value.trim()) {
    toast.error('请输入令牌名称')
    return
  }
  if (newTokenScopes.value.length === 0) {
    toast.error('请至少选择一项访问权限')
    return
  }
  apiTokenLoading.value = true
  try {
    const res = await identityCommands.createToken({
      name: newTokenName.value.trim(),
      expires_in_days: newTokenExpiry.value,
      scopes: newTokenScopes.value
    })
    createdToken.value = res.token
    createdTokenScopes.value = res.scopes
    toast.success('令牌创建成功，请立即复制保存')
    await loadApiTokens()
    newTokenName.value = ''
  } catch (e: any) {
    toast.error(e.message || '创建失败')
  } finally {
    apiTokenLoading.value = false
  }
}

function apiTokenScopeLabel(scope: string) {
  return apiTokenScopeOptions.find(option => option.value === scope)?.label || scope
}

async function deleteApiToken() {
  if (!tokenToRevoke.value || apiTokenLoading.value) return
  const id = tokenToRevoke.value.id
  apiTokenLoading.value = true
  try {
    await identityCommands.deleteToken(id)
    toast.success('令牌已删除')
    await loadApiTokens()
    tokenToRevoke.value = null
  } catch (e: any) {
    toast.error(e.message || '删除失败')
  } finally {
    apiTokenLoading.value = false
  }
}

async function copyToken(token: string) {
  await copyText(token)
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    manualCopyText.value = ''
    toast.success('已复制到剪贴板')
  } catch {
    manualCopyText.value = text
    toast.warning('无法访问剪贴板，请在弹窗中手动复制')
  }
}

// Notification functions
async function openNotificationModal() {
  const owner = identityReads.identity.value
  if (owner.userId === null) return
  showNotificationModal.value = true
  if (notificationLoading.value) return
  notificationLoading.value = true
  notificationReady.value = false
  notificationBaseline.value = null
  notificationError.value = ''
  try {
    const settings = await settingsReads.notifications()
    if (!isCurrentRead(owner)) return
    Object.assign(notificationForm.value, settings)
    clearNotificationCredentialInputs()
    notificationBaseline.value = JSON.stringify(notificationForm.value)
    notificationReady.value = true
  } catch (e: any) {
    if (isCurrentRead(owner)) notificationError.value = e.message || '读取通知配置失败'
  } finally {
    if (isCurrentRead(owner)) notificationLoading.value = false
  }
}

function clearNotificationCredentialInputs() {
  notificationForm.value.wecom_webhook = ''
  notificationForm.value.dingtalk_webhook = ''
  notificationForm.value.dingtalk_secret = ''
  notificationForm.value.smtp_password = ''
  notificationForm.value.webhook_url = ''
  notificationForm.value.webhook_secret = ''
}

function buildNotificationUpdateParams(): UpdateNotificationParams {
  const {
    dingtalk_secret: dingtalkSecret,
    smtp_password: smtpPassword,
    webhook_secret: webhookSecret,
    ...params
  } = notificationForm.value

  return {
    ...params,
    ...(dingtalkSecret.trim() ? { dingtalk_secret: dingtalkSecret.trim() } : {}),
    ...(smtpPassword.trim() ? { smtp_password: smtpPassword.trim() } : {}),
    ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {})
  }
}

async function saveNotificationSettings() {
  if (!notificationReady.value || notificationLoading.value || testingChannel.value) return
  notificationLoading.value = true
  try {
    await settingsCommands.updateNotifications(buildNotificationUpdateParams())
    clearNotificationCredentialInputs()
    notificationBaseline.value = JSON.stringify(notificationForm.value)
    toast.success('保存成功')
    showNotificationModal.value = false
  } catch (e: any) {
    toast.error(e.message || '保存失败')
  } finally {
    notificationLoading.value = false
  }
}

async function testNotification(channel: string) {
  if (!notificationReady.value || notificationLoading.value || testingChannel.value) return
  testingChannel.value = channel
  try {
    let result
    switch (channel) {
      case 'wecom':
        result = await settingsCommands.testWecom(notificationForm.value.wecom_webhook)
        break
      case 'dingtalk':
        result = await settingsCommands.testDingtalk(notificationForm.value.dingtalk_webhook, notificationForm.value.dingtalk_secret)
        break
      case 'email':
        if (!notificationForm.value.smtp_host) {
          toast.warning('请填写SMTP服务器配置')
          return
        }
        result = await settingsCommands.testEmail({
          smtp_host: notificationForm.value.smtp_host,
          smtp_port: notificationForm.value.smtp_port,
          smtp_user: notificationForm.value.smtp_user,
          smtp_password: notificationForm.value.smtp_password,
          smtp_from: notificationForm.value.smtp_from,
          email_to: notificationForm.value.email_to
        })
        break
      case 'webhook':
        result = await settingsCommands.testWebhook(notificationForm.value.webhook_url, notificationForm.value.webhook_secret)
        break
    }
    if (result?.success) {
      toast.success('测试成功')
    } else {
      toast.error(result?.message || '测试失败')
    }
  } catch (e: any) {
    toast.error(e.message || '测试失败')
  } finally {
    testingChannel.value = null
  }
}

// Password
function openPasswordModal() {
  passwordForm.value = { oldPassword: '', newPassword: '', confirmPassword: '' }
  passwordError.value = ''
  passwordSuccess.value = false
  passwordComposing.value = false
  showPasswordModal.value = true
}

async function handleChangePassword() {
  if (passwordLoading.value || passwordSuccess.value) return
  const owner = identityReads.identity.value
  passwordError.value = ''
  if (!passwordForm.value.oldPassword) {
    passwordError.value = '请输入当前密码'
    return
  }
  
  if (passwordForm.value.newPassword.length < 8) {
    passwordError.value = '新密码至少8位'
    return
  }
  if (passwordForm.value.newPassword !== passwordForm.value.confirmPassword) {
    passwordError.value = '两次密码不一致'
    return
  }
  
  passwordLoading.value = true
  try {
    await authApi.changePassword(passwordForm.value.oldPassword, passwordForm.value.newPassword)
    if (!isCurrentRead(owner)) return
    passwordSuccess.value = true
    setTimeout(() => {
      if (!isCurrentRead(owner)) return
      showPasswordModal.value = false
      authStore.clearSession()
      router.replace('/login')
    }, 1500)
  } catch (e: any) {
    passwordError.value = e.message || '修改失败'
  } finally {
    passwordLoading.value = false
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// Backup
async function handleBackup() {
  backupLoading.value = true
  toast.info('正在创建备份...')
  try {
    const response = await backupApi.download()
    const blob = response.data
    const filename = `backup_${dayjs().format('YYYYMMDD_HHmmss')}.json`
    downloadBlob(blob, filename)
    toast.success('备份成功；文件未加密，请妥善保管')
  } catch (e: any) {
    toast.error(e.message || '备份失败')
  } finally {
    backupLoading.value = false
  }
}

async function openTransactionImport() {
  if (transactionImportWriting.value) return
  const generation = transactionImportRequests.begin()
  billMode.value = false
  billAccountId.value = ''
  showTransactionImportModal.value = true
  transactionImportFile.value = null
  transactionImportPreview.value = null
  transactionImportHistory.value = []
  transactionImportLoading.value = true
  try {
    const history = await dataToolsReads.imports()
    if (!transactionImportRequests.isLatest(generation)) return
    transactionImportHistory.value = history.list || []
    const latest = transactionImportHistory.value[0]
    const restoredPreview = latest
      ? await dataToolsReads.importDetail(latest.id)
      : null
    if (transactionImportRequests.isLatest(generation)) {
      if (latest && restoredPreview?.id !== latest.id) throw Error('导入批次不匹配，请重新读取')
      transactionImportPreview.value = restoredPreview
    }
  } catch (error: any) {
    if (transactionImportRequests.isLatest(generation)) toast.error(error.message || '恢复最近导入状态失败')
  } finally {
    if (transactionImportRequests.isLatest(generation)) transactionImportLoading.value = false
  }
}

function closeTransactionImport() {
  if (transactionImportLoading.value || transactionImportWriting.value) return
  transactionImportRequests.begin()
  showTransactionImportModal.value = false
  transactionImportFile.value = null
  transactionImportPreview.value = null
  transactionImportHistory.value = []
}

function handleTransactionImportFileSelect(event: Event) {
  const target = event.target as HTMLInputElement
  if (transactionImportWriting.value) {
    target.value = ''
    return
  }
  transactionImportRequests.begin()
  transactionImportLoading.value = false
  transactionImportFile.value = target.files?.[0] || null
  target.value = ''
  transactionImportPreview.value = null
}

async function previewTransactionImport() {
  if (transactionImportLoading.value) return
  if (!transactionImportFile.value) {
    toast.warning('请选择交易文件')
    return
  }
  if (billMode.value && (!billTarget.value || billAccounts.isError.value)) return
  const generation = transactionImportRequests.begin()
  transactionImportLoading.value = true
  try {
    const preview = await transactionImportApi.preview(transactionImportFile.value, billMode.value ? billTarget.value?.id : undefined)
    if (!transactionImportRequests.isLatest(generation)) return
    if (preview.status !== 'previewed' || !preview.id) throw Error('预览状态异常，请重新读取批次')
    const matchesSource = billMode.value ? billChannel(preview.format) : ['csv', 'json'].includes(preview.format)
    if (!matchesSource) throw Error('文件与所选来源不符，请切换来源后重新预览')
    setTransactionImportPreview(preview)
  } catch (error: any) {
    if (transactionImportRequests.isLatest(generation)) toast.error(error.message || '导入预览失败')
  } finally {
    if (transactionImportRequests.isLatest(generation)) transactionImportLoading.value = false
  }
}

async function validateTransactionImport() {
  if (transactionImportLoading.value) return
  const preview = transactionImportPreview.value
  if (!preview) return
  const generation = transactionImportRequests.begin()
  transactionImportLoading.value = true
  try {
    const validated = await transactionImportApi.validate(preview.id)
    if (!transactionImportRequests.isLatest(generation)) return
    if (validated.id !== preview.id || validated.status !== 'validated') throw Error('校验状态未确认，请重新读取批次')
    setTransactionImportPreview(validated)
  } catch (error: any) {
    if (transactionImportRequests.isLatest(generation)) toast.error(error.message || '重新验证失败')
  } finally {
    if (transactionImportRequests.isLatest(generation)) transactionImportLoading.value = false
  }
}

async function commitTransactionImport() {
  if (transactionImportLoading.value) return
  const preview = transactionImportPreview.value
  if (!preview || !transactionImportCanCommit.value || reconciling.value) return
  if (billChannel(preview.format)) {
    reconciling.value = true
    return
  }
  await writeTransactionImport(preview, 'commit')
}

function returnFromReconciliation(reload: boolean) {
  reconciling.value = false
  const preview = transactionImportPreview.value
  if (reload && preview) {
    transactionImportPreview.value = null
    transactionImportFile.value = null
    void selectTransactionImport(preview)
  }
}

async function rollbackTransactionImport() {
  if (transactionImportLoading.value) return
  const preview = transactionImportPreview.value
  if (!preview || preview.status !== 'committed') return
  refreshImportExpiry()
  if (!transactionImportCanRollback.value || Date.parse(preview.expires_at) <= Date.now()) return
  await writeTransactionImport(preview, 'rollback')
}

async function writeTransactionImport(preview: TransactionImportPreview, action: 'commit' | 'rollback') {
  const generation = transactionImportRequests.begin()
  transactionImportLoading.value = true
  transactionImportWriting.value = true
  try {
    const updated = await transactionImportApi[action](preview.id)
    if (!transactionImportRequests.isLatest(generation)) return
    const expected = action === 'commit' ? 'committed' : 'rolled_back'
    if (updated.id !== preview.id || updated.status !== expected) throw Error('操作结果未确认')
    setTransactionImportPreview(updated)
  } catch (error: any) {
    if (!transactionImportRequests.isLatest(generation)) return
    transactionImportPreview.value = null
    transactionImportFile.value = null
    toast.error(`${error.message || '操作结果未确认'}，请重新读取近期批次`)
  } finally {
    if (transactionImportRequests.isLatest(generation)) {
      transactionImportLoading.value = false
      transactionImportWriting.value = false
    }
  }
}

function setTransactionImportPreview(preview: TransactionImportPreview) {
  transactionImportPreview.value = preview
  transactionImportHistory.value = [
    preview,
    ...transactionImportHistory.value.filter(item => item.id !== preview.id)
  ]
}

async function selectTransactionImport(preview: TransactionImportPreview) {
  if (transactionImportLoading.value) return
  const generation = transactionImportRequests.begin()
  transactionImportLoading.value = true
  try {
    const selected = await dataToolsReads.importDetail(preview.id)
    if (!transactionImportRequests.isLatest(generation)) return
    if (selected.id !== preview.id) throw Error('导入批次不匹配，请重新读取')
    billMode.value = false
    billAccountId.value = ''
    setTransactionImportPreview(selected)
    transactionImportFile.value = null
  } catch (error: any) {
    if (transactionImportRequests.isLatest(generation)) toast.error(error.message || '加载导入批次失败')
  } finally {
    if (transactionImportRequests.isLatest(generation)) transactionImportLoading.value = false
  }
}

function transactionImportTypeLabel(type: string) {
  return type === 'income' ? '收入' : type === 'expense' ? '支出' : type === 'transfer' ? '转账' : type
}

function transactionImportStatusLabel(status: string, expiresAt?: string) {
  return status === 'previewed'
    ? '待确认'
    : status === 'validated'
      ? '已验证'
      : status === 'committed'
        ? !expiresAt || !Number.isFinite(Date.parse(expiresAt)) ? '已导入，期限未确认' : Date.parse(expiresAt) <= importNow.value ? '已导入，撤销已过期' : '可撤销'
        : status === 'rolled_back'
          ? '已撤销'
          : status
}

// Auto backup functions
async function openAutoBackupModal() {
  showAutoBackupModal.value = true
  if (autoBackupLoading.value) return
  await Promise.all([loadAutoBackupSettings(), loadAutoBackupFiles()])
}

async function loadAutoBackupSettings() {
  if (autoBackupLoading.value) return
  const owner = identityReads.identity.value
  if (owner.userId === null) return
  autoBackupLoading.value = true
  autoBackupReady.value = false
  autoBackupBaseline.value = null
  autoBackupError.value = ''
  try {
    const settings = await dataToolsReads.backupSettings()
    if (!isCurrentRead(owner)) return
    autoBackupForm.value = {
      enabled: settings.enabled || false,
      frequency: settings.frequency || 'daily',
      hour: settings.hour ?? 3,
      max_backups: settings.max_backups || 10
    }
    autoBackupBaseline.value = JSON.stringify(autoBackupForm.value)
    autoBackupReady.value = true
  } catch (e: any) {
    if (isCurrentRead(owner)) autoBackupError.value = e.message || '读取自动备份配置失败'
  } finally {
    if (isCurrentRead(owner)) autoBackupLoading.value = false
  }
}

async function loadAutoBackupFiles() {
  if (autoBackupFilesLoading.value) return
  const owner = identityReads.identity.value
  if (owner.userId === null) return
  autoBackupFilesLoading.value = true
  autoBackupFilesError.value = ''
  try {
    const files = await dataToolsReads.backupFiles()
    if (!isCurrentRead(owner)) return
    autoBackupFiles.value = files.files || []
  } catch (e: any) {
    if (isCurrentRead(owner)) {
      autoBackupFiles.value = []
      autoBackupFilesError.value = e.message || '读取备份文件列表失败'
    }
  } finally {
    if (isCurrentRead(owner)) autoBackupFilesLoading.value = false
  }
}

async function saveAutoBackupSettings() {
  if (!autoBackupReady.value || autoBackupLoading.value) return
  autoBackupLoading.value = true
  try {
    await backupApi.save(autoBackupForm.value)
    autoBackupBaseline.value = JSON.stringify(autoBackupForm.value)
    toast.success('自动备份设置已保存')
    showAutoBackupModal.value = false
  } catch (e: any) {
    toast.error(e.message || '保存失败')
  } finally {
    autoBackupLoading.value = false
  }
}

async function triggerAutoBackup() {
  autoBackupLoading.value = true
  try {
    await backupApi.trigger()
    toast.success('备份已触发')
    // Reload file list
    const files = await dataToolsReads.backupFiles()
    autoBackupFiles.value = files.files || []
  } catch (e: any) {
    toast.error(e.message || '备份失败')
  } finally {
    autoBackupLoading.value = false
  }
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
watch(identityReads.identity, () => {
  transactionImportRequests.begin()
  transactionImportLoading.value = false
  transactionImportWriting.value = false
  billMode.value = false
  billAccountId.value = ''
  profileOwner.value = null
  profileReady.value = false
  profileLoading.value = false
  profileReadError.value = ''
  profileBaseline.value = null
  notificationBaseline.value = null
  autoBackupBaseline.value = null
  draftToDiscard.value = null
  avatarUploading.value = false
  profileForm.value = { nickname: '', email: '', avatar: '', bio: '' }
  createdToken.value = null
  createdTokenScopes.value = []
  apiTokens.value = []
  apiTokenLoading.value = false
  apiTokenReadError.value = ''
  tokenToRevoke.value = null
  notificationReady.value = false
  notificationLoading.value = false
  entryPathReady.value = false
  entryPathLoading.value = false
  autoBackupReady.value = false
  autoBackupLoading.value = false
  autoBackupFilesLoading.value = false
  autoBackupFiles.value = []
  transactionImportPreview.value = null
  transactionImportHistory.value = []
  transactionImportFile.value = null
  clearNotificationCredentialInputs()
  showProfileModal.value = false
  showNotificationModal.value = false
  showSecurityModal.value = false
  showApiTokenModal.value = false
  showAutoBackupModal.value = false
  showTransactionImportModal.value = false
  showPasswordModal.value = false
  passwordForm.value = { oldPassword: '', newPassword: '', confirmPassword: '' }
})
watch(identityReads.tokenState.data, value => {
  if (!disposed && value) {
    apiTokens.value = value.list
    apiTokenReadError.value = ''
  }
})
watch(dataToolsReads.state.imports.data, value => {
  if (!disposed && value) transactionImportHistory.value = value.list
})
watch(dataToolsReads.state.backupFiles.data, value => {
  if (!disposed && value) autoBackupFiles.value = value.files
})
</script>

<template>
  <FinancePage title="设置" @click.capture="captureSettingsTrigger">
    <template #actions><button type="button" aria-label="退出登录" :class="uiFinanceIconButton" @click="openLogoutModal"><LogOut :size="19" /></button></template>

      <button type="button" class="finance-profile-trigger w-full" aria-label="编辑个人信息" @click="openProfileModal">
        <span class="finance-profile-avatar"><img v-if="currentProfile?.avatar" :src="currentProfile.avatar" alt="个人头像" /><User v-else :size="24" /></span>
        <span class="flex-1 min-w-0"><span class="finance-title-line"><span class="text-base font-semibold">{{ currentProfile?.nickname || '个人资料' }}</span></span><span v-if="currentProfile?.bio" class="finance-subtitle block">{{ currentProfile.bio }}</span></span>
        <ChevronRight :size="17" aria-hidden="true" />
      </button>

    <div class="space-y-6">
       <!-- Stats Cards -->
       <div class="settings-stats">
          <button type="button" @click="navigateTo('transactions')">
            <span>累计记账</span><strong class="font-nums">{{ userStats.totalTransactions ?? '—' }}</strong>
            <ChevronRight :size="15" aria-hidden="true" />
          </button>
          <button type="button" @click="navigateTo('accounts')">
            <span>账户数量</span><strong class="font-nums">{{ userStats.accountCount ?? '—' }}</strong>
            <ChevronRight :size="15" aria-hidden="true" />
          </button>
       </div>

      <!-- Settings Groups -->
      <div class="settings-groups">
        <div v-for="(group, gi) in menuGroups" :key="gi">
          <h2 class="settings-group-title">{{ group.title }}</h2>
          <div class="settings-surface">
            <button
              v-for="(item, ii) in group.items"
              :key="ii"
              class="settings-row group"
              :aria-label="item.label"
              :aria-describedby="item.label === '外观设置' ? 'settings-appearance-hint' : 'restore' in item && restoreStatus ? 'settings-restore-state' : undefined"
              @click="item.action"
            >
              <div 
                class="settings-symbol" :data-tone="item.tone"
              >
                <component :is="item.icon" :size="18" aria-hidden="true" />
              </div>
              <div class="flex-1 min-w-0 text-left"><div class="settings-row-label">{{ item.label }}</div><div v-if="item.label === '外观设置'" id="settings-appearance-hint" class="finance-subtitle">{{ item.desc }}</div></div>
              
              <span v-if="'restore' in item && restoreStatus" id="settings-restore-state" role="status">{{ restoreStatus }}</span>
              <ChevronRight :size="16" class="settings-chevron" aria-hidden="true" />
            </button>
            <LedgerBookmarks v-if="group.title === '数据管理'" />
            <OfflineEntrySettings v-if="group.title === '数据管理' && supportsOfflineEntry()" class="px-4" />
          </div>
        </div>
      </div>

      <!-- Version -->
      <div class="text-center py-4">
          <p :class="uiFinanceMuted">Personal Ledger v{{ appVersion }}</p>
      </div>
    </div>

    <!-- Logout Confirm Modal -->
    <AppDialog v-if="showLogoutModal" title="确认退出" initial-focus="[data-logout-cancel]" :busy="false" :return-focus="settingsTrigger" sheet @close="closeLogoutModal()">
      <fieldset :disabled="false" :class="fieldsetClass" @click.capture="captureNestedTrigger"><p class="text-[13px] text-gray-500 dark:text-gray-400 mb-6 leading-relaxed">确定要退出登录吗？下次登录需要重新输入密码。</p></fieldset>
      <template #footer><button
              data-logout-cancel
              class="flex-1 py-2 text-[17px] text-blue-500 font-medium active:opacity-70 transition"
              @click="closeLogoutModal"
             :disabled="false">
              取消
            </button>
            <div class="w-px bg-gray-200/50 dark:bg-white/10"></div>
            <button
              class="flex-1 py-2 text-[17px] text-red-500 font-medium active:opacity-70 transition"
              @click="handleLogout"
             :disabled="false">
              退出
            </button></template>
    </AppDialog>

    <!-- About Modal -->
    <AppDialog v-if="showAboutModal" title="关于应用" :busy="false" :return-focus="settingsTrigger" sheet @close="showAboutModal = false">
      <fieldset :disabled="false" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div class="w-20 h-20 bg-gradient-to-br from-primary to-blue-600 rounded-[20px] flex items-center justify-center mx-auto mb-6 shadow-xl shadow-primary/20">
            <Wallet class="text-white" :size="40" />
          </div>
          <h3 class="text-2xl font-bold mb-2 text-gray-900 dark:text-white text-center">Personal Ledger</h3>
          <p class="text-gray-500 dark:text-gray-400 mb-8 leading-relaxed text-center text-sm">
            简单、安全、优雅的<br>个人记账助手
          </p>
          
          <div class="bg-gray-50/50 dark:bg-white/5 rounded-2xl p-4 mb-8 text-xs text-gray-500 dark:text-gray-400 space-y-2 border border-gray-100/50 dark:border-white/5">
            <div class="flex justify-between">
              <span>当前版本</span>
              <span :class="uiMediumText">v{{ appVersion }}</span>
            </div>
            <div class="flex justify-between">
              <span>开源协议</span>
              <span :class="uiMediumText">MIT License</span>
            </div>
            <div class="flex justify-between">
              <span>开发者</span>
              <span :class="uiMediumText">Sky</span>
            </div>
          </div></fieldset>
      <template #footer><button
            class="w-full py-3 bg-black dark:bg-white text-white dark:text-black rounded-xl font-medium hover:opacity-80 transition shadow-lg"
            @click="showAboutModal = false"
           :disabled="false">
            知道了
          </button></template>
    </AppDialog>

    <!-- Password Modal -->
    <AppDialog v-if="showPasswordModal" title="修改密码" :busy="passwordLoading || passwordSuccess" :return-focus="settingsTrigger" sheet @close="showPasswordModal = false">
      <form id="settings-password-form" ref="passwordFormElement" @submit.prevent="submitPassword" @compositionstart="passwordComposing = true" @compositionend="passwordComposing = false" @keydown.enter="guardComposingSubmit($event, passwordComposing)">
      <fieldset :disabled="passwordLoading || passwordSuccess" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div v-if="passwordSuccess" class="p-10 text-center">
            <div class="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4 animate-bounce">
              <Check class="text-green-500" :size="32" />
            </div>
            <h4 class="text-lg font-bold text-gray-900 dark:text-white mb-2">修改成功</h4>
            <p class="text-gray-500 dark:text-gray-400 text-sm">即将重新登录...</p>
          </div>
          
          <div v-else class="space-y-4">
            <div class="space-y-1.5">
              <label :class="captionInlineClass">当前密码</label>
              <input name="passwordForm-oldPassword" aria-label="当前密码" :style="uiControlBounds"
                v-model="passwordForm.oldPassword"
                type="password"
                autocomplete="current-password"
                required
                class="w-full h-12 px-4 bg-gray-50 dark:bg-black/30 rounded-xl border-0 outline-hidden focus:ring-2 focus:ring-primary/20 transition-all font-medium text-gray-900 dark:text-white"
              />
            </div>
            <div class="space-y-1.5">
              <label :class="captionInlineClass">新密码</label>
              <input name="passwordForm-newPassword" aria-label="新密码" :style="uiControlBounds"
                v-model="passwordForm.newPassword"
                type="password"
                autocomplete="new-password"
                required
                minlength="8"
                placeholder="至少8位"
                :class="inputStrongClass"
              />
            </div>
            <div class="space-y-1.5">
              <label :class="captionInlineClass">确认新密码</label>
              <input name="passwordForm-confirmPassword" aria-label="确认新密码" :style="uiControlBounds"
                v-model="passwordForm.confirmPassword"
                type="password"
                autocomplete="new-password"
                required
                @input="($event.target as HTMLInputElement).setCustomValidity('')"
                placeholder="再次输入新密码"
                :class="inputStrongClass"
              />
            </div>
            
            <div v-if="passwordError" role="alert" class="text-red-500 text-xs flex items-center gap-2 bg-red-50 dark:bg-red-900/30 p-3 rounded-xl">
              <Info :size="14" />
              {{ passwordError }}
            </div>


          </div></fieldset>
      </form>
      <template #footer v-if="!passwordSuccess"><button :aria-busy="passwordLoading"
              type="submit"
              form="settings-password-form"
              :class="uiPrimarySubmit"
              :disabled="passwordLoading"
            >
              {{ passwordLoading ? '修改中...' : '确认修改' }}
            </button></template>
    </AppDialog>

    <RestoreBackupDialog v-if="showRestoreModal" :return-focus="settingsTrigger" @close="showRestoreModal = false" />

    <!-- Transaction Import Modal -->
    <AppDialog v-if="showTransactionImportModal" title="交易导入" :busy="transactionImportWriting" :return-focus="settingsTrigger" sheet @close="closeTransactionImport()">
      <BillReconciliation v-if="reconciling && transactionImportPreview" :preview="transactionImportPreview"
        :read="dataToolsReads.reconciliation" :submit="transactionImportApi.reconcile"
        @busy="transactionImportWriting = $event" @back="returnFromReconciliation" @done="setTransactionImportPreview" />
      <fieldset v-else :disabled="transactionImportWriting" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div class="space-y-5">
            <input ref="transactionFileInput" type="file" :accept="billMode ? '.csv,.xlsx' : '.csv,.json,text/csv,application/json'" class="hidden" tabindex="-1" aria-label="交易文件" :disabled="transactionImportWriting" @change="handleTransactionImportFileSelect" />
            <div v-if="!transactionImportPreview" class="space-y-3">
              <div class="flex gap-2 text-sm">
                <button v-for="external in [false, true]" :key="String(external)" type="button"
                  class="flex-1 min-h-11 rounded-xl px-2" :aria-pressed="billMode === external"
                  :class="billMode === external ? 'bg-cyan-100 text-cyan-900 dark:bg-cyan-900 dark:text-cyan-100' : uiMutedButton"
                  @click="billMode !== external && changeImportMode(external)">
                  {{ external ? '微信支付 / 支付宝' : '标准文件' }}
                </button>
              </div>
              <template v-if="billMode">
                <label class="block text-sm">目标账户
                  <select v-model="billAccountId" name="bill-account" :style="uiControlBounds" :class="uiPlainInput" :disabled="transactionImportLoading || billAccounts.isError.value">
                    <option value="" disabled>请选择活跃账户</option>
                    <option v-for="account in activeBillAccounts" :key="account.id" :value="account.id">{{ account.name }}</option>
                  </select>
                </label>
                <p v-if="billAccounts.isPending.value" role="status">正在读取账户…</p>
                <button v-else-if="billAccounts.isError.value || !activeBillAccounts.length" type="button" :class="uiMutedButton" @click="billAccounts.refetch()">
                  {{ billAccounts.isError.value ? '账户读取失败' : '暂无活跃账户' }}，重新读取
                </button>
              </template>
            </div>
              <button
                v-if="!transactionImportPreview"
                type="button"
                class="block w-full border-2 border-dashed rounded-2xl p-7 text-center cursor-pointer transition-all focus-visible:outline-2 focus-visible:outline-cyan-500"
                :class="transactionImportFile ? 'border-cyan-400 bg-cyan-50 dark:bg-cyan-900/20' : 'border-gray-300 dark:border-gray-600 hover:border-cyan-400'"
                :disabled="transactionImportWriting"
                @click="transactionFileInput?.click()"
              >
                <Check v-if="transactionImportFile" :size="32" class="mx-auto mb-2 text-cyan-600" />
                <Upload v-else :size="32" class="mx-auto mb-2 text-gray-400" />
                <span class="block break-all font-medium text-sm text-gray-800 dark:text-gray-100">
                  {{ transactionImportFile ? transactionImportFile.name : billMode ? '选择原始账单文件' : '选择交易 CSV 或 JSON 文件' }}
                </span>
                <span v-if="billMode" class="block" :class="uiQuietHint">微信支付 CSV / XLSX，支付宝 CSV。请先解压，最大 5 MB、10,000 行。</span>
                <span v-else class="block" :class="uiQuietHint">最大 5 MB、10,000 行。支持收支导入；转账须包含转入账户。当前导出 CSV 用于查看分析，不是完整备份。</span>
              </button>

            <template v-if="transactionImportPreview">
              <p ref="billPreviewTitle" tabindex="-1" class="break-all text-sm font-medium">{{ transactionImportPreview.filename }}
                <span v-if="billChannel(transactionImportPreview.format)" class="block">
                  {{ billChannel(transactionImportPreview.format) }} · 目标账户 {{ transactionImportPreview.rows.find(row => row.account)?.account || '未确认' }}
                </span>
              </p>
              <dl class="import-counts" aria-label="批次统计">
                <div><dt>总行数</dt><dd>{{ transactionImportPreview.total_rows }}</dd></div>
                <div v-if="transactionImportPreview.status === 'committed'">
                  <dt>已导入</dt><dd :class="{ 'import-positive': transactionImportPreview.created_rows }">{{ transactionImportPreview.created_rows }}</dd>
                </div>
                <div v-else-if="transactionImportPreview.status === 'rolled_back'">
                  <dt>已撤销</dt><dd>{{ transactionImportPreview.rolled_back_rows }}</dd>
                </div>
                <div v-else>
                  <dt>去重后</dt><dd :class="{ 'import-positive': transactionImportPreview.valid_rows > transactionImportPreview.duplicate_rows }">{{ transactionImportPreview.valid_rows - transactionImportPreview.duplicate_rows }}</dd>
                </div>
                <template v-if="billChannel(transactionImportPreview.format) && transactionImportPreview.status === 'committed'">
                  <div><dt>关联</dt><dd>{{ transactionImportPreview.linked_rows ?? 0 }}</dd></div>
                  <div><dt>跳过</dt><dd>{{ transactionImportPreview.skipped_rows ?? 0 }}</dd></div>
                </template>
                <div><dt>错误</dt><dd :class="{ 'import-issue': transactionImportPreview.invalid_rows }">{{ transactionImportPreview.invalid_rows }}</dd></div>
                <div><dt>重复</dt><dd :class="{ 'import-warning': transactionImportPreview.duplicate_rows }">{{ transactionImportPreview.duplicate_rows }}</dd></div>
              </dl>

              <p v-if="transactionImportPreview.status === 'committed' && transactionImportPreview.created_rows === 0" role="status" class="import-note"><Info :size="17" aria-hidden="true" />{{ hasBillDecisions ? '对账完成，未新增交易。' : '未新增交易，已跳过重复记录。' }}</p>
              <div v-else-if="transactionImportPreview.status === 'committed'" role="status" class="rounded-2xl bg-(--ledger-success-surface) p-4 text-sm text-(--ledger-success-text)">
                <p>已导入 {{ transactionImportPreview.created_rows }} 条。整批撤销会移除这些记录。修改交易后将无法整批撤销。</p>
                <p v-if="importDeadline !== null" class="mt-2">
                  撤销截止：<time :datetime="transactionImportPreview.expires_at">{{ dayjs(transactionImportPreview.expires_at).format('YYYY-MM-DD HH:mm:ss Z') }}</time>（本地时间）。
                  <span v-if="importExpired">已过期，无法撤销本批导入。</span>
                </p>
                <p v-else class="mt-2">尚未确认撤销截止时间，暂不能撤销。请重新读取本批导入。</p>
                <button v-if="importDeadline === null" type="button" :class="uiMutedButton" :disabled="transactionImportLoading" @click="selectTransactionImport(transactionImportPreview)">重新读取本批导入</button>
              </div>
              <div v-else-if="transactionImportPreview.status === 'rolled_back'" role="status" class="import-note">
                已撤销 {{ transactionImportPreview.rolled_back_rows }} 条，本次导入未再影响账本。
              </div>
              <p v-else role="status" class="import-note">
                <Info :size="17" aria-hidden="true" />
                {{ transactionImportPreview.status === 'validated' ? '已重新验证，尚未入账' : '导入预览，尚未入账' }}
              </p>

              <div v-if="transactionImportPreview.rows.length" class="border border-gray-200 dark:border-white/10 rounded-2xl overflow-hidden">
                <div class="max-h-72 overflow-auto">
                  <table class="import-rows w-full text-sm">
                    <thead class="sticky top-0 bg-gray-50 dark:bg-[#252527] text-left text-xs text-gray-500">
                      <tr>
                        <th class="px-3 py-2.5">行</th>
                        <th class="px-3 py-2.5">交易</th>
                        <th class="px-3 py-2.5">账户 / 分类</th>
                        <th class="px-3 py-2.5">校验</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-gray-100 dark:divide-white/5">
                      <tr v-for="row in transactionImportPreview.rows" :key="row.row">
                        <td class="px-3 py-3 text-gray-400">{{ row.row }}</td>
                        <td class="px-3 py-3 text-gray-800 dark:text-gray-100">
                          <div class="font-medium">{{ transactionImportTypeLabel(row.type) }} · {{ row.amount.toFixed(2) }}</div>
                          <div :class="uiQuietCaptionBelow">{{ row.transaction_date }}</div>
                        </td>
                        <td class="px-3 py-3 text-gray-600 dark:text-gray-300">
                          <div>{{ row.account || '—' }}</div>
                          <div :class="uiQuietCaptionBelow">{{ row.category || '无分类' }}</div>
                        </td>
                        <td class="px-3 py-3">
                          <span v-if="hasBillDecisions && row.valid && !row.duplicate">已核对</span>
                          <span v-else-if="row.valid && !row.duplicate" class="import-positive">{{ transactionImportPreview.status === 'committed' ? '已导入' : transactionImportPreview.status === 'rolled_back' ? '已撤销' : billChannel(transactionImportPreview.format) ? '待对账' : '可导入' }}</span>
                          <span v-else-if="row.duplicate" class="import-warning">重复，跳过</span>
                          <div v-for="issue in row.errors" :key="issue" class="import-issue">{{ issue }}</div>
                          <div v-for="warning in row.warnings" :key="warning" class="import-warning">{{ warning }}</div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div v-if="transactionImportPreview.rows_truncated" class="px-3 py-2 text-xs text-gray-400 bg-gray-50 dark:bg-white/5">
                  最多展示 200 行，优先显示错误行。
                </div>
              </div>
            </template>

            <button v-if="transactionImportPreview" type="button" class="min-h-11 inline-flex items-center gap-2 px-3 rounded-xl text-sm font-medium text-cyan-700 dark:text-cyan-300 cursor-pointer hover:bg-cyan-50 dark:hover:bg-cyan-900/20" :disabled="transactionImportWriting" @click="transactionFileInput?.click()">
              <FolderOpen :size="17" />
              选择其他文件
            </button>
            <button v-if="transactionImportPreview" type="button" :class="uiMutedButton" @click="changeImportMode(!billMode)">
              {{ billMode ? '改用标准文件' : '微信支付 / 支付宝' }}
            </button>

            <section v-if="transactionImportOtherHistory.length" aria-labelledby="transaction-import-history-title" class="space-y-2">
              <h4 id="transaction-import-history-title" class="text-sm font-semibold text-gray-700 dark:text-gray-200">近期批次</h4>
              <div class="rounded-2xl bg-gray-50 dark:bg-white/5 divide-y divide-gray-100 dark:divide-white/5 overflow-hidden">
                <button
                  v-for="item in transactionImportOtherHistory"
                  :key="item.id"
                  type="button"
                  class="w-full min-h-11 px-3 py-2 flex items-center gap-3 text-left hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50"
                  :disabled="transactionImportLoading"
                  @click="selectTransactionImport(item)"
                >
                  <span class="flex-1 min-w-0">
                    <span class="block text-sm font-medium text-gray-800 dark:text-gray-100 truncate">{{ item.filename }}</span>
                    <span class="block text-xs text-gray-400">{{ item.total_rows }} 条 · {{ item.status === 'committed' && item.created_rows === 0 ? '无新增' : transactionImportStatusLabel(item.status, item.expires_at) }}</span>
                  </span>
                  <ChevronRight :size="17" :class="uiQuietText" />
                </button>
              </div>
            </section>
          </div></fieldset>
      <template v-if="!reconciling" #footer><button class="min-h-11 px-5 rounded-xl border border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-300 font-medium" :disabled="transactionImportLoading" @click="closeTransactionImport">
              {{ transactionImportPreview?.status === 'committed' || transactionImportPreview?.status === 'rolled_back' ? '关闭' : '取消' }}
            </button>
            <button :aria-busy="transactionImportLoading"
              v-if="!transactionImportPreview"
              :class="uiCyanButton"
              :disabled="!transactionImportFile || transactionImportLoading || (billMode && (!billTarget || billAccounts.isError.value))"
              @click="previewTransactionImport"
            >
              {{ transactionImportLoading ? '解析中...' : '生成预览' }}
            </button>
            <template v-else-if="transactionImportPreview.status === 'previewed' || transactionImportPreview.status === 'validated'">
              <button class="min-h-11 px-5 rounded-xl border border-cyan-200 text-cyan-700 dark:text-cyan-300 font-medium disabled:opacity-50" :disabled="transactionImportLoading" @click="validateTransactionImport">
                重新验证
              </button>
              <button :aria-busy="transactionImportLoading" :class="uiCyanButton" :disabled="!transactionImportCanCommit || transactionImportLoading" @click="commitTransactionImport">
                {{ billChannel(transactionImportPreview.format) ? '逐笔对账' : transactionImportLoading ? '提交中...' : `确认导入 ${transactionImportPreview.valid_rows - transactionImportPreview.duplicate_rows} 条` }}
              </button>
            </template>
            <button :aria-busy="transactionImportLoading"
              v-else-if="transactionImportPreview.status === 'committed' && transactionImportPreview.created_rows > 0"
              class="min-h-11 px-5 rounded-xl bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 font-semibold disabled:opacity-50"
              :disabled="transactionImportLoading || !transactionImportCanRollback"
              @click="rollbackTransactionImport"
            >
              {{ transactionImportLoading ? '撤销中...' : importExpired ? '撤销已过期' : '撤销本次导入' }}
            </button></template>
    </AppDialog>

    <!-- Notification Settings Modal -->
    <AppDialog v-if="showNotificationModal" title="通知设置" :busy="notificationLoading || !!testingChannel" :return-focus="settingsTrigger" sheet @close="requestSettingsClose('notification')">
      <fieldset :disabled="notificationLoading || !!testingChannel" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div v-if="notificationLoading" class="p-10 text-center">
            <div :class="uiLoadingSpinner"></div>
            <p :class="uiCenteredHint">加载配置...</p>
          </div>

          <div v-else-if="notificationError" class="space-y-3" role="alert">
            <p :class="uiErrorText">{{ notificationError }}，读取成功后才能修改。</p>
            <button :class="uiMutedButton" @click="openNotificationModal">重新读取通知配置</button>
          </div>
          
          <div v-else class="space-y-6">
            <!-- Master Toggle -->
            <div class="flex items-center justify-between p-4 bg-gray-50 dark:bg-white/5 rounded-2xl">
              <div>
                <div class="font-medium text-gray-900 dark:text-white text-sm">启用通知</div>
                <div class="text-xs text-gray-500 mt-0.5">开启后将根据配置发送提醒</div>
              </div>
              <button 
                type="button" role="switch" aria-label="启用通知" :aria-checked="notificationForm.enabled"
                class="w-12 h-7 shrink-0 rounded-full transition-colors duration-200 relative"
                :class="notificationForm.enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'"
                @click="notificationForm.enabled = !notificationForm.enabled"
              >
                <div class="absolute top-1 w-5 h-5 bg-white rounded-full shadow-md transition-transform duration-200" :class="notificationForm.enabled ? 'translate-x-6' : 'translate-x-1'"></div>
              </button>
            </div>

            <!-- Channel Tabs -->
            <div role="group" aria-label="通知渠道" class="flex gap-1 p-1 bg-gray-100 dark:bg-white/5 rounded-xl">
              <button 
                v-for="(tab, index) in notifyChannels"
                :key="tab.value"
                type="button"
                :aria-pressed="activeNotifyTab === tab.value"
                class="flex-1 py-2 text-xs font-medium rounded-lg transition-all"
                :class="activeNotifyTab === tab.value ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'"
                @click="activeNotifyTab = tab.value"
                @keydown="moveSettingSegment($event, index, 'notification')"
              >
                {{ tab.label }}
              </button>
            </div>

            <p v-if="activeNotifyTab !== 'email'" :class="uiCaptionHint">
              已保存的地址不会回显；留空保存会保留原配置，留空试发会安全复用已保存地址。
            </p>

            <!-- WeCom Config -->
            <div v-if="activeNotifyTab === 'wecom'" class="space-y-4">
              <div :class="uiRowBetween">
                <span :class="uiFieldLabel">启用企业微信</span>
                <button 
                  type="button" role="switch" aria-label="启用企业微信" :aria-checked="notificationForm.wecom_enabled"
                  :class="[toggleClass, notificationForm.wecom_enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.wecom_enabled = !notificationForm.wecom_enabled"
                >
                  <div :class="[switchThumbClass, notificationForm.wecom_enabled ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">Webhook 地址</label>
                <input name="notificationForm-wecom_webhook" aria-label="Webhook 地址" :style="uiControlBounds" v-model="notificationForm.wecom_webhook" type="text" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxx" :class="inputMutedClass" />
              </div>
              <button :aria-busy="testingChannel === 'wecom'" :class="buttonWideClass" :disabled="testingChannel === 'wecom'" @click="testNotification('wecom')">
                {{ testingChannel === 'wecom' ? '测试中...' : '发送测试消息' }}
              </button>
            </div>

            <!-- DingTalk Config -->
            <div v-if="activeNotifyTab === 'dingtalk'" class="space-y-4">
              <div :class="uiRowBetween">
                <span :class="uiFieldLabel">启用钉钉</span>
                <button 
                  type="button" role="switch" aria-label="启用钉钉" :aria-checked="notificationForm.dingtalk_enabled"
                  :class="[toggleClass, notificationForm.dingtalk_enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.dingtalk_enabled = !notificationForm.dingtalk_enabled"
                >
                  <div :class="[switchThumbClass, notificationForm.dingtalk_enabled ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">Webhook 地址</label>
                <input name="notificationForm-dingtalk_webhook" aria-label="Webhook 地址" :style="uiControlBounds" v-model="notificationForm.dingtalk_webhook" type="text" placeholder="https://oapi.dingtalk.com/robot/send?access_token=xxx" :class="inputMutedClass" />
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">加签密钥（可选）</label>
                <input name="notificationForm-dingtalk_secret" aria-label="加签密钥（可选）" :style="uiControlBounds" v-model="notificationForm.dingtalk_secret" type="password" autocomplete="new-password" placeholder="地址留空或不变时，留空保留已存密钥" :class="inputMutedClass" />
                <p :class="uiCaptionHint">更换 Webhook 地址时，密钥留空会清除旧密钥。</p>
              </div>
              <button :aria-busy="testingChannel === 'dingtalk'" :class="buttonWideClass" :disabled="testingChannel === 'dingtalk'" @click="testNotification('dingtalk')">
                {{ testingChannel === 'dingtalk' ? '测试中...' : '发送测试消息' }}
              </button>
            </div>

            <!-- Email Config -->
            <div v-if="activeNotifyTab === 'email'" class="space-y-4">
              <div :class="uiRowBetween">
                <span :class="uiFieldLabel">启用邮箱</span>
                <button 
                  type="button" role="switch" aria-label="启用邮箱" :aria-checked="notificationForm.email_enabled"
                  :class="[toggleClass, notificationForm.email_enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.email_enabled = !notificationForm.email_enabled"
                >
                  <div :class="[switchThumbClass, notificationForm.email_enabled ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div :class="uiTwoColumnGrid">
                <div class="space-y-1.5">
                  <label :class="captionSimpleClass">SMTP 服务器</label>
                  <input name="notificationForm-smtp_host" aria-label="SMTP 服务器" :style="uiControlBounds" v-model="notificationForm.smtp_host" type="text" placeholder="smtp.qq.com" :class="inputMutedClass" />
                </div>
                <div class="space-y-1.5">
                  <label :class="captionSimpleClass">端口</label>
                  <input name="notificationForm-smtp_port" aria-label="端口" :style="uiControlBounds" v-model.number="notificationForm.smtp_port" type="number" placeholder="587" :class="inputMutedClass" />
                </div>
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">邮箱账号</label>
                <input name="notificationForm-smtp_user" aria-label="邮箱账号" :style="uiControlBounds" v-model="notificationForm.smtp_user" type="text" placeholder="your@email.com" :class="inputMutedClass" />
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">密码/授权码</label>
                <input name="notificationForm-smtp_password" aria-label="密码/授权码" :style="uiControlBounds" v-model="notificationForm.smtp_password" type="password" autocomplete="new-password" placeholder="留空则使用已保存的密码" :class="inputMutedClass" />
              </div>
              <div class="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-xl">
                <p class="text-xs text-blue-600 dark:text-blue-400">
                  测试邮件和提醒均发送至：{{ notificationForm.email_to.trim() || (profileReady ? profileForm.email.trim() || '尚未设置收件邮箱' : '个人信息邮箱（尚未读取成功）') }}
                </p>
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass" for="notification-email-to">收件邮箱</label>
                <input name="notificationForm-email_to" aria-label="收件邮箱" :style="uiControlBounds" id="notification-email-to" v-model="notificationForm.email_to" type="email" placeholder="留空则使用个人信息中的邮箱" :class="inputMutedClass" />
              </div>
              <button :aria-busy="testingChannel === 'email'" :class="buttonWideClass" :disabled="testingChannel === 'email'" @click="testNotification('email')">
                {{ testingChannel === 'email' ? '测试中...' : '发送测试邮件' }}
              </button>
            </div>

            <!-- Webhook Config -->
            <div v-if="activeNotifyTab === 'webhook'" class="space-y-4">
              <div :class="uiRowBetween">
                <span :class="uiFieldLabel">启用 Webhook</span>
                <button 
                  type="button" role="switch" aria-label="启用 Webhook" :aria-checked="notificationForm.webhook_enabled"
                  :class="[toggleClass, notificationForm.webhook_enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.webhook_enabled = !notificationForm.webhook_enabled"
                >
                  <div :class="[switchThumbClass, notificationForm.webhook_enabled ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">Webhook URL</label>
                <input name="notificationForm-webhook_url" aria-label="Webhook URL" :style="uiControlBounds" v-model="notificationForm.webhook_url" type="text" placeholder="https://your-server.com/webhook" :class="inputMutedClass" />
              </div>
              <div class="space-y-1.5">
                <label :class="captionSimpleClass">密钥（可选）</label>
                <input name="notificationForm-webhook_secret" aria-label="密钥（可选）" :style="uiControlBounds" v-model="notificationForm.webhook_secret" type="password" autocomplete="new-password" placeholder="地址留空或不变时，留空保留已存密钥" :class="inputMutedClass" />
                <p :class="uiCaptionHint">更换 Webhook 地址时，密钥留空会清除旧密钥。</p>
              </div>
              <button :aria-busy="testingChannel === 'webhook'" :class="buttonWideClass" :disabled="testingChannel === 'webhook'" @click="testNotification('webhook')">
                {{ testingChannel === 'webhook' ? '测试中...' : '发送测试请求' }}
              </button>
            </div>

            <!-- Notification Options -->
            <div class="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-4">
              <h4 :class="uiBoldCaption">通知选项</h4>
              <div :class="uiRowBetween">
                <span :class="uiBodyText">还款日提醒</span>
                <button 
                  type="button" role="switch" aria-label="还款日提醒" :aria-checked="notificationForm.notify_payment_due"
                  :class="[toggleClass, notificationForm.notify_payment_due ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.notify_payment_due = !notificationForm.notify_payment_due"
                >
                  <div :class="[switchThumbClass, notificationForm.notify_payment_due ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div :class="uiRowBetween">
                <span :class="uiBodyText">预算超支提醒</span>
                <button 
                  type="button" role="switch" aria-label="预算超支提醒" :aria-checked="notificationForm.notify_budget_alert"
                  :class="[toggleClass, notificationForm.notify_budget_alert ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.notify_budget_alert = !notificationForm.notify_budget_alert"
                >
                  <div :class="[switchThumbClass, notificationForm.notify_budget_alert ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div :class="uiRowBetween">
                <span :class="uiBodyText">借款到期提醒</span>
                <button 
                  type="button" role="switch" aria-label="借款到期提醒" :aria-checked="notificationForm.notify_lending_due"
                  :class="[toggleClass, notificationForm.notify_lending_due ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.notify_lending_due = !notificationForm.notify_lending_due"
                >
                  <div :class="[switchThumbClass, notificationForm.notify_lending_due ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div :class="uiRowBetween">
                <span :class="uiBodyText">物品到期提醒</span>
                <button
                  type="button" role="switch" aria-label="物品到期提醒" :aria-checked="notificationForm.notify_inventory_expiry"
                  :class="[toggleClass, notificationForm.notify_inventory_expiry ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.notify_inventory_expiry = !notificationForm.notify_inventory_expiry"
                >
                  <div :class="[switchThumbClass, notificationForm.notify_inventory_expiry ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
                            <div :class="uiRowBetween">
                <span :class="uiBodyText">年度报告通知</span>
                <button 
                  type="button" role="switch" aria-label="年度报告通知" :aria-checked="notificationForm.notify_annual_report"
                  :class="[toggleClass, notificationForm.notify_annual_report ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600']"
                  @click="notificationForm.notify_annual_report = !notificationForm.notify_annual_report"
                >
                  <div :class="[switchThumbClass, notificationForm.notify_annual_report ? 'translate-x-5' : 'translate-x-1']"></div>
                </button>
              </div>
              <div :class="uiRowBetween">
                <span :class="uiBodyText">提前提醒天数</span>
                <select name="notificationForm-advance_days" :style="uiControlBounds" v-model.number="notificationForm.advance_days" class="h-9 px-3 bg-gray-50 dark:bg-black/30 rounded-lg border-0 outline-hidden text-sm text-gray-900 dark:text-white">
                  <option :value="1">1 天</option>
                  <option :value="2">2 天</option>
                  <option :value="3">3 天</option>
                  <option :value="5">5 天</option>
                  <option :value="7">7 天</option>
                </select>
              </div>
            </div>
          </div></fieldset>
      <template #footer><button :aria-busy="notificationLoading"
              class="w-full h-12 bg-primary-solid text-white rounded-xl font-bold hover:bg-primary-hover active:bg-primary-pressed disabled:opacity-50 transition shadow-lg shadow-primary/20"
              :disabled="notificationLoading || !notificationReady || !!testingChannel"
              @click="saveNotificationSettings"
            >
              {{ notificationLoading ? '保存中...' : '保存设置' }}
            </button></template>
    </AppDialog>

    <!-- Security Entry Path Modal -->
    <AppDialog v-if="showSecurityModal" title="安全入口" :busy="entryPathLoading" :return-focus="settingsTrigger" sheet @close="showSecurityModal = false">
      <fieldset :disabled="entryPathLoading" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div v-if="entryPathError" class="space-y-3" role="alert">
            <p :class="uiErrorText">{{ entryPathError }}，读取成功后才能修改。</p>
            <button :class="uiMutedButton" @click="openSecurityModal">重新读取安全入口</button>
          </div>
          <div v-else-if="!entryPathReady" :class="uiMutedBody">读取安全入口...</div>
          <div v-else class="space-y-6">
            <!-- Info Notice -->
            <div class="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 border border-amber-100 dark:border-amber-900/30">
              <div class="flex gap-3">
                <Shield :size="18" class="text-amber-500 flex-shrink-0 mt-0.5" />
                <div :class="uiWarningText">
                  <p class="font-medium mb-1">类似宝塔面板的安全入口</p>
                  <p class="text-xs opacity-90">
                    启用后，必须通过指定路径才能访问系统，直接访问根路径将返回 404。
                  </p>
                </div>
              </div>
            </div>

            <!-- Status -->
            <div class="flex items-center justify-between p-4 bg-gray-50 dark:bg-black/30 rounded-xl">
              <span :class="uiBodyText">当前状态</span>
              <span v-if="entryPathEnabled" class="px-2 py-0.5 bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded text-xs font-medium">已启用</span>
              <span v-else class="px-2 py-0.5 bg-gray-100 dark:bg-gray-700 text-gray-500 rounded text-xs font-medium">未启用</span>
            </div>

            <!-- Entry Path Input -->
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">入口路径</label>
              <div class="flex gap-2">
                <input name="entryPath" :style="uiControlBounds"
                  v-model="entryPath"
                  type="text"
                  placeholder="/your-secret-path"
                  class="flex-1 h-11 px-4 bg-gray-50 dark:bg-black/30 border border-gray-200 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-hidden focus:ring-2 focus:ring-primary/50 font-mono text-sm"
                />
                <button
                  @click="generateEntryPath"
                  :disabled="entryPathLoading || !entryPathReady"
                  class="h-11 px-3 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700 transition"
                  title="生成随机路径"
                >
                  <RefreshCw :size="18" :class="{ 'animate-spin': entryPathLoading }" />
                </button>
              </div>
              <p class="text-xs text-gray-500 mt-2">以 / 开头，例如: /my-secret-2024；不能使用 /api、/assets 等系统路径。</p>
              <p v-if="entryPathIsDraft" class="text-xs text-amber-600 mt-2">当前路径尚未保存，保存后生效。</p>
            </div>

            <!-- Current URL Preview -->
            <div v-if="entryPath" class="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-xl">
              <p class="text-xs text-blue-600 dark:text-blue-400 mb-2">{{ entryPathIsDraft ? '待保存地址' : '完整访问地址' }}:</p>
              <div :class="uiRowGap2">
                <code class="flex-1 text-xs font-mono text-blue-700 dark:text-blue-300 break-all">
                  {{ entryFullUrl }}
                </code>
                <button
                  @click="copyEntryUrl"
                  class="p-2 hover:bg-blue-100 dark:hover:bg-blue-800/30 rounded-lg transition"
                  title="复制"
                >
                  <Copy :size="16" class="text-blue-500" />
                </button>
              </div>
            </div>
          </div></fieldset>
      <template #footer><button :aria-busy="entryPathLoading"
              class="w-full h-11 bg-primary-solid text-white rounded-xl font-medium hover:bg-primary-hover active:bg-primary-pressed disabled:opacity-50 transition"
              :disabled="entryPathLoading || !entryPathReady"
              @click="saveEntryPath"
            >
              {{ entryPathLoading ? '保存中...' : '保存设置' }}
            </button>
            <button
              v-if="entryPathEnabled"
              class="w-full h-11 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-xl font-medium hover:bg-red-100 dark:hover:bg-red-900/30 transition"
              :disabled="entryPathLoading || !entryPathReady"
              @click="disableEntryPath"
            >
              禁用安全入口
            </button></template>
    </AppDialog>

    <!-- API Token Modal -->
    <AppDialog v-if="showApiTokenModal" title="API Token 管理" :busy="apiTokenLoading" :return-focus="settingsTrigger" sheet @close="showApiTokenModal = false">
      <fieldset :disabled="apiTokenLoading" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div class="space-y-6">
            <!-- Info -->
            <div class="bg-cyan-50 dark:bg-cyan-900/20 rounded-xl p-4 border border-cyan-100 dark:border-cyan-900/30">
              <div class="flex gap-3">
                <Key :size="18" class="text-cyan-500 flex-shrink-0 mt-0.5" />
                <div class="text-sm text-cyan-700 dark:text-cyan-300">
                  <p class="font-medium mb-1">用于 App 或 API 访问</p>
                  <p class="text-xs opacity-90">
                    创建令牌后，可在手机 App 中使用此令牌进行身份验证，无需每次输入密码。
                  </p>
                </div>
              </div>
            </div>

            <!-- Create New Token -->
            <div class="space-y-3">
              <h4 :class="uiBoldCaption">创建新令牌</h4>
              <div class="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_8.5rem] gap-3">
                <label class="space-y-1.5">
                  <span :class="uiSmallFieldLabel">令牌名称</span>
                  <input name="newTokenName" aria-label="令牌名称" :style="uiControlBounds"
                    v-model="newTokenName"
                    type="text"
                    maxlength="100"
                    autocomplete="off"
                    placeholder="例如：我的手机"
                    class="w-full h-11 px-4 bg-gray-50 dark:bg-black/30 rounded-xl border-0 outline-hidden focus:ring-2 focus:ring-primary/20 transition-all text-sm text-gray-900 dark:text-white placeholder:text-gray-400"
                  />
                </label>
                <label class="space-y-1.5">
                  <span :class="uiSmallFieldLabel">有效期</span>
                  <select name="newTokenExpiry" aria-label="令牌有效期" :style="uiControlBounds" v-model.number="newTokenExpiry" class="w-full h-11 px-3 bg-gray-50 dark:bg-black/30 rounded-xl border-0 outline-hidden text-sm text-gray-900 dark:text-white">
                    <option :value="30">30 天</option>
                    <option :value="90">90 天</option>
                    <option :value="365">1 年</option>
                    <option :value="0">永不过期</option>
                  </select>
                </label>
              </div>
              <fieldset class="space-y-2">
                <legend class="text-xs font-medium text-gray-500 dark:text-gray-400">最小访问权限</legend>
                <label
                  v-for="scope in apiTokenScopeOptions"
                  :key="scope.value"
                  class="min-h-11 flex items-center gap-3 px-3 py-2 rounded-xl bg-gray-50 dark:bg-black/20 cursor-pointer"
                >
                  <input name="newTokenScopes" :style="uiControlBounds"
                    v-model="newTokenScopes"
                    type="checkbox"
                    :value="scope.value"
                    class="w-5 h-5 rounded border-gray-300 text-primary focus:ring-primary/30"
                  />
                  <span class="flex-1 min-w-0">
                    <span class="block text-sm font-medium text-gray-900 dark:text-white">{{ scope.label }}</span>
                    <span class="block text-xs text-gray-500 dark:text-gray-400">{{ scope.description }}</span>
                  </span>
                </label>
              </fieldset>
              <p v-if="newTokenExpiry === 0" class="text-xs text-amber-600 dark:text-amber-400">
                永不过期令牌风险更高，建议仅用于无法定期轮换的受控设备。
              </p>
              <button
                class="w-full h-11 bg-primary-solid text-white rounded-xl font-medium hover:bg-primary-hover active:bg-primary-pressed disabled:opacity-50 transition flex items-center justify-center gap-2"
                :disabled="apiTokenLoading || !newTokenName.trim() || newTokenScopes.length === 0"
                @click="createApiToken"
              >
                <Plus :size="18" />
                创建令牌
              </button>
            </div>

            <!-- Created Token (show once) -->
            <div v-if="createdToken" class="bg-green-50 dark:bg-green-900/20 rounded-xl p-4 border border-green-200 dark:border-green-900/30">
              <div class="flex items-center gap-2 mb-2">
                <Check :size="18" class="text-green-500" />
                <span class="text-sm font-bold text-green-700 dark:text-green-300">令牌创建成功！</span>
              </div>
              <p class="text-xs text-green-600 dark:text-green-400 mb-3">请立即复制并保存，此令牌只显示一次：</p>
              <div :class="uiRowGap2">
                <code class="flex-1 text-xs font-mono text-green-700 dark:text-green-300 bg-green-100 dark:bg-green-900/30 p-2 rounded-lg break-all">
                  {{ createdToken }}
                </code>
                <button
                  @click="copyToken(createdToken)"
                  class="min-w-11 min-h-11 p-2 hover:bg-green-100 dark:hover:bg-green-800/30 rounded-lg transition flex items-center justify-center"
                  aria-label="复制新令牌"
                >
                  <Copy :size="16" class="text-green-500" />
                </button>
              </div>
              <div class="flex flex-wrap gap-1.5 mt-3" aria-label="新令牌权限">
                <span
                  v-for="scope in createdTokenScopes"
                  :key="scope"
                  class="px-2 py-1 rounded-full bg-green-100 dark:bg-green-900/30 text-[11px] font-medium text-green-700 dark:text-green-300"
                >
                  {{ apiTokenScopeLabel(scope) }}
                </span>
              </div>
            </div>

            <!-- Token List -->
            <div class="space-y-3">
              <h4 :class="uiBoldCaption">已创建的令牌</h4>
              <div v-if="apiTokenError" role="alert" class="space-y-2 text-sm">
                <p :class="uiErrorText">读取令牌列表失败：{{ apiTokenError }}</p>
                <p v-if="apiTokens.length" :class="uiMutedBody">下方为上次读取的旧数据，可能已有变化。</p>
                <button type="button" :class="uiMutedButton" :disabled="apiTokenLoading" @click="loadApiTokens">重新读取令牌</button>
              </div>
              <p v-else-if="apiTokenLoading && apiTokens.length" :class="uiMutedBody" role="status">正在重新读取令牌，下方暂显示旧数据。</p>
              <div v-if="apiTokenLoading && apiTokens.length === 0" class="text-center py-4">
                <div class="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full mx-auto"></div>
              </div>
              <p v-else-if="apiTokenError && apiTokens.length === 0" :class="uiMutedBody">尚未确认当前令牌列表。</p>
              <div v-else-if="apiTokens.length === 0" class="text-center py-6 text-gray-400 text-sm">
                暂无令牌
              </div>
              <div v-else class="space-y-2">
                <div v-for="token in apiTokens" :key="token.id" class="flex items-center gap-3 p-3 bg-gray-50 dark:bg-black/20 rounded-xl">
                  <div class="w-10 h-10 rounded-full bg-cyan-100 dark:bg-cyan-900/30 flex items-center justify-center">
                    <Smartphone :size="18" class="text-cyan-500" />
                  </div>
                  <div class="flex-1 min-w-0">
                    <p class="font-medium text-sm text-gray-900 dark:text-white truncate">{{ token.name }}</p>
                    <p :class="uiMutedCaption">
                      <span class="font-mono">{{ token.token_prefix }}...</span>
                      <span v-if="token.last_used_at" class="ml-2">最后使用: {{ dayjs(token.last_used_at).format('MM-DD HH:mm') }}</span>
                      <span v-if="token.expires_at" class="ml-2 text-orange-500">{{ dayjs(token.expires_at).format('YYYY-MM-DD') }} 过期</span>
                    </p>
                    <div class="flex flex-wrap gap-1 mt-1.5" :aria-label="`${token.name} 的权限`">
                      <span
                        v-for="scope in token.scopes || []"
                        :key="scope"
                        class="px-1.5 py-0.5 rounded-md bg-white dark:bg-white/10 text-[10px] font-medium text-gray-600 dark:text-gray-300"
                      >
                        {{ apiTokenScopeLabel(scope) }}
                      </span>
                    </div>
                  </div>
                  <button
                    @click="tokenToRevoke = token" :disabled="apiTokenLoading"
                    class="min-w-11 min-h-11 p-2 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg transition flex items-center justify-center"
                    :aria-label="`撤销令牌 ${token.name}`"
                  >
                    <Trash2 :size="16" class="text-red-500" />
                  </button>
                </div>
              </div>
            </div>
          </div></fieldset>

    </AppDialog>

    <!-- Profile Edit Modal -->
    <AppDialog v-if="showProfileModal" title="编辑个人信息" :busy="profileLoading || avatarUploading" :return-focus="settingsTrigger" sheet @close="requestSettingsClose('profile')">
      <form id="settings-profile-form" ref="profileFormElement" @submit.prevent="submitProfile" @compositionstart="profileComposing = true" @compositionend="profileComposing = false" @keydown.enter="guardComposingSubmit($event, profileComposing)">
      <fieldset :disabled="profileLoading || avatarUploading" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div v-if="profileLoading" class="p-10 text-center">
            <div :class="uiLoadingSpinner"></div>
            <p :class="uiCenteredHint">加载中...</p>
          </div>

          <div v-else-if="profileError" class="space-y-3" role="alert">
            <p :class="uiErrorText">{{ profileError }}，读取成功后才能修改。</p>
            <button type="button" :class="uiMutedButton" @click="loadProfile">重新读取个人信息</button>
          </div>
          
          <div v-else class="space-y-4">
            <div class="space-y-1.5">
              <label :class="captionInlineClass">昵称</label>
              <input name="profileForm-nickname" aria-label="昵称" :style="uiControlBounds"
                v-model="profileForm.nickname"
                type="text"
                placeholder="输入昵称"
                :class="inputStrongClass"
              />
            </div>
            <div class="space-y-1.5">
              <label :class="captionInlineClass">邮箱</label>
              <input name="profileForm-email" aria-label="邮箱" :style="uiControlBounds"
                v-model="profileForm.email"
                type="email"
                autocomplete="email"
                placeholder="your@email.com"
                :class="inputStrongClass"
              />
            </div>
            <div class="space-y-1.5">
              <label :class="captionInlineClass">头像</label>
              <div class="flex items-center gap-4">
                <div class="w-16 h-16 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 dark:from-gray-700 dark:to-gray-800 flex items-center justify-center overflow-hidden border border-white/20">
                  <img v-if="profileForm.avatar" :src="profileForm.avatar" class="w-full h-full object-cover" />
                  <User v-else :class="uiQuietText" :size="28" />
                </div>
                <div class="flex-1 min-w-0">
                  <button :aria-busy="avatarUploading"
                    type="button"
                    class="w-full min-h-12 px-4 bg-gray-50 dark:bg-black/30 rounded-xl flex items-center justify-center cursor-pointer hover:bg-gray-100 dark:hover:bg-black/50 transition text-sm text-gray-500 disabled:opacity-50"
                    :disabled="!canSaveProfile"
                    @click="avatarFileInput?.click()"
                  >
                    {{ avatarUploading ? '上传中...' : '上传头像' }}
                  </button>
                  <input ref="avatarFileInput" type="file" accept="image/jpeg,image/png,image/webp" class="hidden" tabindex="-1" aria-label="头像文件" :disabled="!canSaveProfile" @change="handleAvatarUpload" />
                </div>
              </div>
            </div>
            <div class="space-y-1.5">
              <label :class="captionInlineClass">个性签名</label>
              <input name="profileForm-bio" aria-label="个性签名" :style="uiControlBounds"
                v-model="profileForm.bio"
                type="text"
                placeholder="一句话介绍自己"
                maxlength="50"
                :class="inputStrongClass"
              />
            </div>


          </div></fieldset>
      </form>
      <template #footer v-if="profileReady && !profileError"><button :aria-busy="profileLoading"
              type="submit"
              form="settings-profile-form"
              :class="uiPrimarySubmit"
              :disabled="!canSaveProfile"
            >
              {{ profileLoading ? '保存中...' : '保存' }}
            </button></template>
    </AppDialog>

    <!-- Auto Backup Modal -->
    <AppDialog v-if="showAutoBackupModal" title="自动备份设置" :busy="autoBackupLoading" :return-focus="settingsTrigger" sheet @close="requestSettingsClose('backup')">
      <fieldset :disabled="autoBackupLoading" :class="fieldsetClass" @click.capture="captureNestedTrigger"><div v-if="autoBackupLoading" class="p-10 text-center">
            <div :class="uiLoadingSpinner"></div>
            <p :class="uiCenteredHint">加载中...</p>
          </div>

          <div v-else-if="autoBackupError" class="space-y-3" role="alert">
            <p :class="uiErrorText">{{ autoBackupError }}，读取成功后才能修改。</p>
            <button :class="uiMutedButton" @click="loadAutoBackupSettings">重新读取备份配置</button>
          </div>
          
          <div v-else class="space-y-5">
            <!-- Enable toggle -->
            <div :class="uiRowBetween">
              <div>
                <span :class="uiMediumBody">启用自动备份</span>
                <p class="text-xs text-gray-500 mt-0.5">定时自动备份数据到服务器</p>
              </div>
              <button 
                type="button" role="switch" aria-label="启用自动备份" :aria-checked="autoBackupForm.enabled"
                class="w-12 h-7 shrink-0 rounded-full transition-colors"
                :class="autoBackupForm.enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'"
                @click="autoBackupForm.enabled = !autoBackupForm.enabled"
              >
                <div class="w-5 h-5 bg-white rounded-full shadow transition-transform" :class="autoBackupForm.enabled ? 'translate-x-6' : 'translate-x-1'"></div>
              </button>
            </div>

            <!-- Frequency -->
            <div class="space-y-2">
              <label :class="captionInlineClass">备份周期</label>
              <div role="group" aria-label="备份周期" class="grid grid-cols-3 gap-2">
                <button 
                  v-for="(opt, index) in backupFrequencies"
                  :key="opt.value"
                  type="button"
                  :aria-pressed="autoBackupForm.frequency === opt.value"
                  class="py-2.5 rounded-xl text-sm font-medium transition"
                  :class="autoBackupForm.frequency === opt.value ? 'bg-primary-solid text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'"
                  @click="autoBackupForm.frequency = opt.value"
                  @keydown="moveSettingSegment($event, index, 'backup')"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <!-- Hour -->
            <div class="space-y-2">
              <label :class="captionInlineClass">备份时间</label>
              <select name="autoBackupForm-hour" aria-label="备份时间" :style="uiControlBounds"
                v-model="autoBackupForm.hour" 
                :class="uiPlainInput"
              >
                <option v-for="h in 24" :key="h-1" :value="h-1">{{ String(h-1).padStart(2, '0') }}:00</option>
              </select>
            </div>

            <!-- Max backups -->
            <div class="space-y-2">
              <label :class="captionInlineClass">保留备份数量</label>
              <select name="autoBackupForm-max_backups" aria-label="保留备份数量" :style="uiControlBounds"
                v-model="autoBackupForm.max_backups" 
                :class="uiPlainInput"
              >
                <option v-for="n in [5, 10, 20, 30, 50]" :key="n" :value="n">最多保留 {{ n }} 份</option>
              </select>
            </div>

            <!-- Backup list -->
            <p v-if="autoBackupFilesLoading" :class="uiMutedBody">正在读取备份文件列表...</p>
            <div v-else-if="autoBackupFilesError" class="space-y-2" role="alert">
              <p :class="uiErrorText">{{ autoBackupFilesError }}。已加载的备份配置仍可保存。</p>
              <button :class="uiMutedButton" @click="loadAutoBackupFiles">重试文件列表</button>
            </div>
            <div v-if="autoBackupFiles.length > 0" class="space-y-2">
              <label :class="captionInlineClass">已有备份 ({{ autoBackupFiles.length }})</label>
              <div class="max-h-32 overflow-y-auto space-y-1">
                <div 
                  v-for="file in autoBackupFiles" 
                  :key="file.filename"
                  class="flex items-center justify-between p-2 bg-gray-50 dark:bg-black/30 rounded-lg text-xs"
                >
                  <span class="text-gray-600 dark:text-gray-400 truncate flex-1">{{ file.filename }}</span>
                  <span class="text-gray-400 ml-2">{{ formatFileSize(file.size) }}</span>
                </div>
              </div>
            </div>

            <!-- Actions -->

          </div></fieldset>
      <template #footer v-if="autoBackupReady && !autoBackupError"><button
                class="flex-1 py-3 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-xl font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition"
                :disabled="autoBackupLoading || !autoBackupReady"
                @click="triggerAutoBackup"
              >
                立即备份
              </button>
              <button
                class="flex-1 py-3 bg-primary-solid text-white rounded-xl font-medium hover:bg-primary-hover active:bg-primary-pressed transition shadow-lg shadow-primary/20"
                :disabled="autoBackupLoading || !autoBackupReady"
                @click="saveAutoBackupSettings"
              >
                保存设置
              </button></template>
    </AppDialog>

    <AppDialog v-if="draftToDiscard" title="放弃未保存的修改" initial-focus="[data-keep-settings-draft]" sheet @close="draftToDiscard = null">
      <p :class="uiMutedBody">这些修改尚未保存。可以继续编辑，或放弃修改并关闭设置。</p>
      <template #footer>
        <button type="button" data-keep-settings-draft :class="uiFinanceButton" @click="draftToDiscard = null">继续编辑</button>
        <button type="button" :class="uiFinanceDangerButton" @click="discardSettingsDraft">放弃修改</button>
      </template>
    </AppDialog>

    <AppDialog v-if="manualCopyText" title="手动复制" :busy="false" :return-focus="nestedTrigger" sheet @close="manualCopyText = ''">
      <fieldset :disabled="false" :class="fieldsetClass" @click.capture="captureNestedTrigger"><p :class="uiMutedBody">点击下方内容全选后，使用系统复制操作。</p>
          <textarea :style="uiControlBounds" :value="manualCopyText" readonly aria-label="待复制内容" class="w-full min-h-28 rounded-xl p-3 bg-gray-100 dark:bg-gray-800 text-sm font-mono select-text" @focus="($event.target as HTMLTextAreaElement).select()"></textarea></fieldset>
      <template #footer><button class="min-h-11 w-full rounded-xl bg-primary-solid text-white hover:bg-primary-hover active:bg-primary-pressed" @click="manualCopyText = ''" :disabled="false">关闭</button></template>
    </AppDialog>
    <AppDialog v-if="tokenToRevoke" title="撤销令牌" :busy="apiTokenLoading" :return-focus="nestedTrigger" sheet @close="tokenToRevoke = null">
      <p :class="uiFinanceMuted">撤销「{{ tokenToRevoke.name }}」后，使用此令牌的应用将无法访问。</p>
      <template #footer><button :class="uiFinanceButton" :disabled="apiTokenLoading" @click="tokenToRevoke = null">取消</button><button :aria-busy="apiTokenLoading" :class="uiFinanceDangerButton" :disabled="apiTokenLoading" @click="deleteApiToken">{{ apiTokenLoading ? '撤销中…' : '确认撤销' }}</button></template>
    </AppDialog>
  </FinancePage>
</template>

<style scoped>
.import-counts { display:grid; grid-template-columns:repeat(auto-fit,minmax(3.4rem,1fr)); row-gap:12px; align-items:start; padding-block:12px; border-block:1px solid var(--fp-line); text-align:center; }
.import-counts dt { color:var(--fp-secondary); font-size:.75rem; }
.import-counts dd { margin:4px 0 0; font-size:1.125rem; font-weight:650; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.import-note { display:flex; gap:7px; align-items:center; color:var(--fp-secondary); font-size:.875rem; }
.import-note svg { flex:none; }
.import-positive { color:var(--ledger-success-text); }
.import-issue { color:var(--ledger-error-text); }
.import-warning { color:var(--ledger-warning-text); }
@media (max-width: 540px) {
  .import-rows thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .import-rows tr { display:grid; grid-template-columns:auto 1fr; padding:8px; }
  .import-rows td { padding:2px 6px; overflow-wrap:anywhere; }
  .import-rows td:first-child { grid-row:span 3; }
  .import-rows td:first-child::after { content:' 行'; }
}

.settings-groups { display:grid; grid-template-columns:minmax(0,1fr); gap:20px; }
.settings-surface,.settings-stats { background:var(--ledger-surface); border:1px solid var(--fp-line); border-radius:var(--ledger-card-radius); overflow:hidden; }
.settings-stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
.settings-stats button { padding:12px 16px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px; align-items:center; text-align:left; font-size:13px; color:var(--fp-secondary); }
.settings-stats button + button { border-inline-start:1px solid var(--fp-line); }
.settings-stats strong { font-size:22px; line-height:1.2; color:var(--fp-ink); overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
.settings-stats svg { grid-area:1/2/3; }
.settings-row:focus-visible,.settings-stats button:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:-3px; }
.settings-stats button:is(:hover,:active) { background:var(--ledger-action-subtle); }
.settings-symbol { display:grid; place-items:center; width:34px; height:34px; border-radius:10px; flex:none; color:var(--ledger-link-ink); background:var(--ledger-action-subtle); }
.settings-symbol[data-tone="success"] { color:var(--ledger-income-ink); }
.settings-symbol[data-tone="warning"] { color:var(--ledger-warning-text); }
.settings-symbol[data-tone="accent"] { color:var(--ledger-series-4); }
.settings-symbol[data-tone="neutral"] { color:var(--fp-secondary); }
.settings-symbol[data-tone] { background:color-mix(in srgb,currentColor 10%,var(--ledger-surface)); }
.settings-chevron { flex:none; color:var(--fp-secondary); }
#settings-restore-state { font-size:12px; font-weight:600; color:var(--ledger-warning-text); }
@media (min-width: 1050px) {
  .settings-groups { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; gap:14px 20px; }
  .settings-groups > :first-child { grid-row:span 2; }
}
.settings-group-title { margin: 0 12px 8px; color: var(--fp-secondary); font-size: 12px; line-height: 1.55; font-weight: 500; }
.settings-row { display: flex; align-items: center; width: 100%; min-height: 58px; gap: 14px; padding: 10px 16px; border-bottom: 1px solid var(--fp-line); text-align: left; transition: background-color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.settings-row:last-child { border-bottom: 0; }
.settings-row:active { background: var(--ledger-action-subtle); }
.settings-row-label { color: var(--fp-ink); font-size: 14px; line-height: 1.5; font-weight: 500; }
@media (hover: hover) and (pointer: fine) { .settings-row:hover { background: var(--ledger-action-subtle); } }
@media (max-width: 767px) {
  .settings-row { min-height: 60px; padding: 10px 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .settings-row { transition: none; }
}
</style>
