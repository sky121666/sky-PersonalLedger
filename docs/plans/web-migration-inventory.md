# Web 全量架构迁移 P0：源码与验证边界盘点

日期：2026-11-04。目标目录：`/Users/sky/项目/sky-PersonalLedger`。

本次依据当前磁盘源码盘点，包含已有 WIP；不代表某个提交、运行中二进制或构建产物的状态。已复用用户注入的根 `AGENTS.md` 并读取 `/Users/sky/.codex/RTK.md`；在 `web/`、`backend/`、`docs/`、`scripts/` 未发现更深层 `AGENTS.md`。本文件是唯一写入范围；没有修改源码、配置或数据，没有启动服务、发送 HTTP、操作浏览器或执行 Git 命令，也没有运行测试、安装、构建。

## 主代理先采用的结论

- 模块迁移须保留三类独立身份：认证会话代际、请求/查询代次、持久化写入 key 与草稿 revision；不能合并成一个通用 loading 或一次自动重试。
- GET 不等于无副作用：健康检查写临时文件，AI 报告读取更新中断状态，通知设置读取可迁移凭据，API Token 认证会写使用时间。打开浏览器页面还可能续期 Cookie、迁移本地待确认记录。
- 历史 E2E 混有真实初始化、CRUD、还款和恢复；`pnpm test:e2e` 会全选。当前主环境约定只允许复用 `http://127.0.0.1:30550`，历史隔离 runner 不可直接沿用。
- 下列按业务迁移单元组织，供既定 P0–P9 方案定位使用；不另定技术栈、目标目录结构或阶段顺序。源码事实以列出的文件为准，迁移时同步保留对应行为测试。

## 路由、入口与模块对应

公共入口：`web/src/main.ts`、`web/src/App.vue`。路由统一在 `web/src/router/index.ts`，使用 hash history、静态字符串的懒加载；`/login`、`/setup` 为公共页面，其余业务在要求认证的 `LayoutView` 下。守卫见 `web/src/router/index.ts:125`。

表内省略的 `.test.ts` 路径与同列生产文件属于相同目录，`views/`、`api/`、`components/`、`modules/` 均相对 `web/src/`；E2E 路径相对 `web/e2e/`。列出的是现有覆盖入口，未执行或认定通过。

| 迁移单元 | 路由 / 当前关键文件 | API / 跨模块入口 | 现有测试入口 |
| --- | --- | --- | --- |
| 应用外壳、导航、外观 | `views/LayoutView.vue`、`views/AppearanceView.vue`；`/appearance`；`components/navigation/`、`stores/workspacePreferences.ts`、`stores/theme.ts`、`components/home/preferences.ts` | 外壳持有全局记账弹窗、草稿架、导航编辑器及统计阅读书签；外观进入首页原编辑器并返回 | `stores/auth.test.ts`、`stores/theme.test.ts`、`stores/workspacePreferences.test.ts`、`components/navigation/catalog.test.ts`、`components/home/preferences.test.ts`；`navigation-display-readonly.e2e.ts`、`appearance-display-readonly.e2e.ts`、`theme-refresh-readonly.e2e.ts` |
| 认证、初始化、传输 | `/login`、`/setup`；`views/LoginView.vue`、`views/SetupView.vue`、`stores/auth.ts`、`utils/request.ts`、`utils/browserAuthQueue.ts`、`utils/tokenRefreshPolicy.ts`、`utils/setupAccess.ts` | `api/auth.ts`、`api/setup.ts`；请求层反向依赖 auth store 与 router，auth API 又经请求层调用 | `utils/request.test.ts`、`utils/browserAuthTransport.test.ts`、`utils/refreshCoordinator.test.ts`、`utils/tokenRefreshPolicy.test.ts`、`utils/setupAccess.test.ts`、`views/loginRecovery.test.ts`；`session-recovery-readonly.e2e.ts` |
| 首页、日历、小组件 | `/`；`views/HomeView.vue`、`composables/useHomeOverview.ts`、`components/CalendarView.vue`、`components/home/{model,readModels,layout,display}.ts`、`components/home/widgets/`、`composables/useWidgetDrag.ts` | 核心读 accounts/statistics/transactions/reminders/budget；按启用组件追加 lending/family/AI/分类预算/账户近期交易 | `composables/useHomeOverview.test.ts`、`composables/useWidgetDrag.test.ts`、`components/home/*.test.ts`、`views/HomeView.audit.test.ts`、`views/loadingIdentity.test.ts`、`views/auditReadModels.test.ts`；`home-widgets-readmodels.e2e.ts`、`home-display-readonly.e2e.ts` |
| 明细、记账、草稿、附件 | `/transactions`；`views/TransactionsView.vue`、`components/TransactionDialog.vue`、`components/FileUpload.vue`、`modules/transactions/`、`utils/{transactionListParams,managedTransaction,attachmentCleanup}.ts` | `api/transaction.ts`、`api/file.ts`；表单读取账户/分类/成员/标签；首页与外壳也装配同一记账弹窗 | `components/{TransactionDialog,persistentTransactionDraft,transactionCreation,transactionDraft,transactionEdit,FileUpload.audit}.test.ts`、`modules/transactions/*.test.ts`、`views/TransactionsView.delete.test.ts`、`api/transactionDelete.test.ts`、`utils/attachmentCleanup.test.ts`；`transaction-drafts-readonly.e2e.ts`、`transaction-edit-readonly.e2e.ts`、`transaction-filters-readonly.e2e.ts` |
| 账户、流水、净值 | `/accounts`、`/account-logs`、`/account-logs/:id`；`views/{AccountsView,AccountLogView}.vue`、`modules/accounts/`、`components/accounts/` | `api/{account,accountLog,netWorth,debt}.ts`；服务端账户汇总、独立净值确认及分期能力是不同契约 | `api/account.test.ts`、`modules/accounts/*.test.ts`、`views/{accountCreation,accountsDebtMode}.test.ts`；`account-wallet-readonly.e2e.ts`、`account-summary-readonly.e2e.ts`、`net-worth-readonly.e2e.ts` |
| 负债、分期、旧提醒 | `/reminders`；`views/DebtManagementView.vue` 内嵌 `views/{DebtView,ReminderView}.vue`；`composables/useDebtWorkspace.ts`、`utils/{debtWriteJournal,pendingRepayment,debtAmounts}.ts`、`components/debt/` | `api/{debt,reminder,account}.ts`；`/debt` 为兼容重定向，保留 query/hash；计划与旧提醒不能互相降级代付 | `router/debtNavigation.test.ts`、`views/debtFlows.test.ts`、`utils/debtWriteJournal.test.ts`、`api/reminderSpendingPolicy.test.ts`、`views/planningMutations.test.ts`；`reminder-spending-policy-readonly.e2e.ts`；`debt-workflows.e2e.ts` 为真实写入套件 |
| 独立借贷 | `/lendings`；`views/LendingView.vue`、`composables/useCreationWrite.ts`、`utils/{creationWriteJournal,pendingRepayment,attachmentCleanup}.ts` | `api/lending.ts`；创建、还款、附件清理与账户余额/交易刷新关联 | `views/{LendingView.audit,creationWrites,planningMutations}.test.ts`、`api/planningApis.test.ts`；`creation-retry-readonly.e2e.ts`、`daily-flow-readonly.e2e.ts` |
| 统计、下钻、年度报告 | `/statistics`、`/report`；`views/{StatisticsView,ReportView}.vue`、`modules/statistics/`、`modules/transactions/drilldown.ts`、`composables/useAnalysisMonth.ts` | `api/{statistics,export}.ts`；统计/预算/家庭/标签共用明细下钻，年度资产趋势仍为账户历史范围 | `modules/statistics/chartDisplay.test.ts`、`modules/transactions/drilldown.test.ts`、`views/{loadingIdentity,auditReadModels,statisticsGradient}.test.ts`、`utils/{chartScale,transactionListParams}.test.ts`；`analysis-drilldown-readonly.e2e.ts`、`statistics-return-readonly.e2e.ts` |
| 预算与家庭 | `/budgets`、`/family`；`views/{BudgetView,FamilyView}.vue`、`modules/budgets/` | `api/{budget,family,category}.ts`；月份、成员、分类及消费统计相互关联，预算编辑采用版本接口 | `modules/budgets/*.test.ts`、`views/{familyBudgetCoverage,familyMemberEdit,planningMutations}.test.ts`；`budget-module-readonly.e2e.ts`、`budget-revisions-readonly.e2e.ts`、`financial-coverage-readonly.e2e.ts` |
| 分类、标签、模板 | `/categories`、`/tags`、`/templates`；`views/{CategoryView,TagView,TemplateView}.vue`、`composables/useCreationWrite.ts` | `api/{category,tag,template}.ts`；分类停用保留历史；标签下钻；模板应用产生真实交易且须保留创建身份 | `views/{categoryRetirement,creationWrites}.test.ts`、`api/featureApis.test.ts`、`components/categoryChoices.test.ts`；`category-retirement-readonly.e2e.ts`、`creation-retry-readonly.e2e.ts` |
| 物品、批次、药箱、到期、分类外观 | `/inventory`；`views/InventoryView.vue`、`modules/inventory/`、`components/inventory/`、`components/icons/` | `api/inventory.ts`；浏览逻辑已提取，写入与待确认恢复仍在 view；远端图标库在请求层之外 | `modules/inventory/*.test.ts`、`components/inventory/*.test.ts`、`components/icons/*.test.ts`；`inventory-organization-readonly.e2e.ts`、`inventory-categories-readonly.e2e.ts`；`inventory.e2e.ts`、`inventory-boundaries.e2e.ts` 为真实写入套件 |
| AI 报告与服务设置 | `/ai`、`/ai/settings`；`views/{AIView,AISettingsView}.vue`、`components/ai/`、`utils/aiReport*.ts` | `api/ai.ts`；报告读取、显式生成、Provider 连接测试、调度触发不能混成普通查询；首页可触发报告读取 | `api/ai.test.ts`、`views/{aiSettings,aiReportFlow,aiReportPresentation}.test.ts`、`utils/aiReportPeriod.test.ts`；`financial-coverage-readonly.e2e.ts`；`ai-report-state.e2e.ts` 为真实接口套件 |
| 设置、导入导出、备份恢复、通知、API Token | `/settings`；`views/SettingsView.vue`、`modules/settings/{RestoreBackupDialog.vue,restoreSession.ts,restoreLock.ts}` | `api/{auth,import,export,notification,system,apiToken,restoreResult}.ts`；备份及自动备份直接在 SettingsView 调用 `get/post/put`，没有独立 backup API 文件 | `views/settingsReliability.test.ts`、`modules/settings/restoreSession.test.ts`、`api/import.test.ts`、`utils/request.test.ts`；`backup-restore-readonly.e2e.ts`、`functional-reliability-readonly.e2e.ts` |

## API 封装必须保留的语义

证据入口：`web/src/utils/request.ts:15`、`:54`、`:71`，以及 `web/src/api/`。统一 base 为同源 `/api/v1`，带 Cookie、CSRF cookie/header 及内存 access token；Vite 同时代理 `/api` 与 `/uploads`，保留浏览器 Host，见 `web/vite.config.ts`。

1. 普通成功响应解包 `{code: 0, data}`；Blob 成功响应保留完整 Axios response。CSV、附件、备份均依赖后者，不能统一按 JSON 再解包。Blob 错误仍需异步解析安全消息，并再次核对会话代际。
2. 每次请求绑定 `_sessionGeneration`，旧会话迟到响应被拒绝；认证排队前已绑定代际，见 `web/src/api/auth.ts:84`。登录/刷新/退出共用 `browserAuthQueue.ts`，保证 Cookie 写入与撤销顺序。
3. 仅符合既有过期契约的 401/40102 才进入一次续期/原请求重放；并发续期按会话合并。临时网络/503 不清会话、不重放业务写；429 仅返回等待提示。不能在新查询层额外默认重试所有失败写入。
4. 安全错误保留 `status`、数值 `code`，不暴露 headers/config/token；恢复错误额外保留匹配 operation ID 的 `restoreResult`。40903、40913、40914、42801、预算版本冲突等有不同处理，不能压成同一字符串错误。
5. 编辑/删除必须保留确认版本：`TransactionDetail.edit_version` → `expected_revision`；批删逐 ID 携带 `expected_revisions`。库存使用 `version/request_id`，预算使用 `expected_revision/effective_month`，净值决定还绑定来源与代表对象版本；不能用一个通用 DTO 替换其含义。
6. 外部 Iconify 请求使用独立 `fetch`，`credentials: 'omit'`、`referrerPolicy: 'no-referrer'`，见 `web/src/components/icons/iconImages.ts`、`web/src/components/inventory/iconLibrary.ts`；不能套用带账本认证的请求实例。

## 浏览器存储 namespace 与待确认记录

这里只读取实现，不读取浏览器现存内容。下列键均是格式模板；同源隔离由浏览器提供，不等于加密，也不保证同 origin 后端切换后的账本身份隔离。

| 对象 | 存储及 namespace | 归属 / 必须保留的行为 | 证据 |
| --- | --- | --- | --- |
| 明暗偏好 | localStorage：`theme` | origin 级，未按用户分区；`web/index.html` 在应用 JS 前读取，store 再接管 | `web/src/stores/theme.ts`、`web/index.html` |
| 首页 / 导航 | localStorage：`personal-ledger:workspace:${encodeURIComponent(apiBase)}:${userId}:${home或navigation}` | 实际 apiBase 为 `/api/v1`；v1 envelope 含 revision/value；显式保存、冲突保留草稿，未来版本不自动覆盖；编辑来源/撤销仅内存保存 | `web/src/components/home/preferences.ts:35`、`:102`；`web/src/stores/workspacePreferences.ts` |
| 普通交易草稿与未确认新建 | IndexedDB `personal-ledger-transaction-drafts` v1，store `records`；前缀 `${encodeURIComponent(apiBase)}:${userId}:`，后接 `draft:new`、`draft:edit:${id}`、`write`、`legacy:${key}` | 草稿保留原编辑版本和附件原始字节；readwrite 事务比较 revision，原请求与草稿版本原子绑定；完成只消费绑定快照，不清另一窗口的新草稿 | `web/src/modules/transactions/draftDatabase.ts:13`、`:69`；`web/src/modules/transactions/drafts.ts:66`、`:195` |
| 旧普通交易未确认请求 | sessionStorage：`personal-ledger:transaction-write:v1:${userId}` | `drafts.ts` 的 `journal.read()` 会写 IDB 及 legacy marker，提交成功后才清旧 session 记录；这个“读”方法有本地迁移副作用 | `web/src/utils/transactionWriteJournal.ts:24`；`web/src/modules/transactions/drafts.ts:168` |
| 账户 / 模板应用 / 借贷创建 | sessionStorage：`personal-ledger:account-creation-write:v1:${owner}`；`personal-ledger:${template或lending}-creation-write:v1:${userId}` | 保留原 key/payload/attempt；先持久化再发请求；结果不明后不因关窗、刷新或后续普通拒绝就新建 key | `web/src/modules/accounts/accountCreation.ts:19`；`web/src/utils/creationWriteJournal.ts`；`web/src/composables/useCreationWrite.ts` |
| 新分期命令 | sessionStorage：`personal-ledger:debt-write:v1:${userId}` | kind 为 plan/payment/allocation/interest/reversal；原 target/payload/key 不变；首次明确拒绝与后续未知结果分开处理 | `web/src/utils/debtWriteJournal.ts`；`web/src/composables/useDebtWorkspace.ts` |
| 旧提醒 / 借贷还款 | sessionStorage：`personal-ledger:pending-repayment:v1:${kind}:${targetId}` | **此键没有 userId/apiBase**；不能宣称所有待确认记录都已有相同归属隔离。迁移时不能清空旧键，或把旧付款补上新口径字段再发 | `web/src/utils/pendingRepayment.ts:11`；`web/src/views/{ReminderView,LendingView}.vue`；`web/src/api/reminderSpendingPolicy.test.ts` |
| 物品待确认新建 | sessionStorage：`personal-ledger:inventory-pending:v1:${encodeURIComponent(owner)}`，owner 实为 `${profile.id}:${profile.created_at}` | item/batch/category 共用单个待确认槽；category 可携带被中断的物品草稿；请求固定 requestId/body；损坏记录阻止新写 | `web/src/components/inventory/pending.ts`；`web/src/views/InventoryView.vue:129` |
| 恢复操作 | localStorage：`personal-ledger:restore:v1:${encodeURIComponent(owner)}`，owner 实为 `/api/v1:${profile.id}`；IDB `personal-ledger-restore-guard` v1/store `guard` | localStorage 留 operation ID/文件名/已知未提交结果；IDB 仅序列化跨窗口 claim/clear；未知/附件待恢复不得清记录或重传文件，只查状态 | `web/src/modules/settings/restoreSession.ts:14`、`:36`、`:47`；`restoreLock.ts`；`RestoreBackupDialog.vue` |
| 初始化访问令牌 | sessionStorage：`ledger_setup_token`，兼有内存回退 | 只服务 setup，请求走 `X-Setup-Token`；初始化成功清除，不应并入普通用户偏好或草稿 | `web/src/utils/setupAccess.ts`、`web/src/stores/auth.ts` |

迁移前先按上述格式区分“普通偏好”“未发送草稿”“结果不明请求”，不对整个 storage namespace 做清空/重置。access token 在内存，refresh session 与 CSRF 由 Cookie 协议维护，不能为了状态统一而写入持久化 store。现有 `/api/v1 + userId` 作用域不是服务端账本 UUID；如改变代理目标、部署子路径或 origin，须单独检验旧记录归属，不假设键自然兼容。

## GET 的真实副作用与只读核验边界

路由证据：`backend/internal/handler/handler.go`，补充注册见 `backend/internal/handler/{debt,inventory}.go`。

| GET 或调用前提 | 当前源码行为 | 对 P0 / 后续验收的含义与证据 |
| --- | --- | --- |
| `/api/v1/health` | storage readiness 缓存有效期 5 秒；首次或缓存失效时在 uploads/backups 创建 `.ledger-readiness-*`，chmod、写一个字节、Sync 后删除 | **不是严格文件只读探针**，本次没有调用。`backend/internal/service/health.go:23`、`:121`；已有 `health_test.go` |
| `/api/v1/ai/reports`、`/api/v1/ai/reports/:id` | List/Get 先恢复中断任务；将本进程未登记为 active 的 running/pending 报告条件更新为 failed，并写错误说明 | **可改业务数据库状态**，不会因此自动重复模型请求；首页启用 AI 卡片也可触达。`backend/internal/service/ai_report.go:402`、`:417` → `ai_report_recovery.go:41` → `backend/internal/repository/ai_report.go:86`；已有 `ai_report_recovery_test.go` |
| `/api/v1/notifications/settings` | 读取已有设置后调用凭据迁移，必要时将旧明文/旧密钥格式重新保护并持久化 | **条件性写凭据字段**，不能作为无写入配置巡检。`backend/internal/service/notification.go:86`、`:293` → `backend/internal/repository/notification.go:56`；不是读取时直接发送测试通知 |
| 任意使用 API Token 认证的受保护 GET | 验证旧明文 Token 时可先持久化哈希；验证成功还写 `last_used_at`，随后才进入 scope 检查及业务 handler | **即使 handler 纯读，认证也写库**。`backend/internal/middleware/middleware.go` 的 `AuthWithAPIToken` → `backend/internal/service/api_token.go:105`、`:118`、`:135` |
| `/api/v1/backup` | 创建一致性读快照并读取附件，持有进程内附件存储写屏障；HTTP 返回下载内容，另有审计日志 | **有锁与下载/日志影响**，当前此路径不等于自动备份落文件，也没有在 `CreateBackup` 中发现替换账本或清理业务数据。`backend/internal/handler/backup.go` → `backend/internal/service/backup.go:152`。不要因叫 Create 就误报为落盘备份 |
| `/api/v1/restore/:operationID` | 加 restore mutex 并读取已有恢复结果 | 当前状态 GET 不重放恢复、不自动补写完成、不清附件恢复门禁。`backend/internal/service/backup_restore_operation.go:117`；不能把它与 `POST /restore`、拒绝预约写入混淆 |

补充：`GET /inventory` 使用一致性读快照；默认分类建立在显式 `POST /inventory/initialize`，不是 GET。`GET /net-worth` 读取一致性快照，决定事实由 `POST /net-worth/decisions` 追加。导入 list/recent/get 读取已持久化流程，preview/validate/commit/rollback 为 POST。证据分别是 `backend/internal/service/{inventory.go,net_worth.go,transaction_import.go}`。以上为这些具体调用链的源码结论，不构成对所有 GET 永久无副作用的承诺；全局 AuditLog 本身也记录请求。

页面导航也不天然只读：路由守卫可能发送 `POST /auth/refresh` 轮换会话，草稿架/弹窗打开会访问或迁移 IndexedDB。P0 不能通过“只浏览页面”替代源码盘点。

## 测试与 fixture 的安全边界

盘点时有 **88 个 `web/src/**/*.test.ts` 文件、73 个 `web/e2e/*.e2e.ts` 文件**；这是文件计数，不是用例数或通过数。

| 入口 | 已核验的边界 | 主代理使用方式 |
| --- | --- | --- |
| `web/vitest.config.ts`、`web/package.json` 的 `test` | Node 环境，发现 `src/**/*.test.ts`；已抽查 API/HTTP 测试用 mock/adapter，组件测试用源码执行 harness，不需要浏览器服务 | 后续按受影响契约挑测试；本次不执行。不能将这些测试解释为真实 DOM、Go API 或浏览器持久化已验证 |
| `web/src/test/componentScript.ts:12` | 执行真实 script setup 和 Vue 响应性，但 `.vue` 子组件及图标为替身，mounted/focus/router 由 harness 代供；部分测试读取固定源码路径/字符串 | 拆分 script/文件后需同步测试入口；原脚本测试通过不证明模板事件、Teleport、焦点栈和 route loader 正确 |
| `web/src/test/draftDatabase.ts:5` | Map + structuredClone 替代 IDB | 可测业务 revision 和拒绝行为，不能证明真实跨页事务、浏览器重启或 WebKit 字节兼容 |
| `web/e2e/fixtures/financeApp.ts:7` | 对匹配应用 origin 的 `/api/v1/**` 做合成响应；refresh 也被 mock；未知写 abort，未知读报错。默认只挂 page，可显式选 contextRoutes；还会写测试浏览器 localStorage 并可冻结时钟 | 可作为后续 30550 浏览器回归基础；新 tab/persistent context 要安装各自拦截。Playwright 独立 `request` 客户端不经过 page 路由；`readonly` 指不碰真实账本，不代表不写浏览器存储或测试产物 |
| `web/e2e/builtAssets.ts:9` | 仅设置 `LEDGER_WEB_E2E_DIST_DIR` 时启用：从目录读取 index/manifest 对应资源，在现有 origin 回放；未 mock 应用 API 或非 GET 请求被挡住，缺 chunk 失败 | 不另起服务；产物模式证明该目录的构建，HMR 模式证明源码，两者需分开说明。未设置变量时该函数直接 return，没有这一层额外兜底 |
| `web/playwright.config.ts:3` | 默认 baseURL 为 **4173**；配置没有 webServer，但默认匹配全部 E2E，三个浏览器项目串行执行 | 后续仅可显式指定现有 `http://127.0.0.1:30550`，并选择已检查的 fixture 套件；改 baseURL 不能自动把全量真实写入套件变安全 |
| `scripts/verify-web-e2e.sh:5` | mktemp、编译 Go、启动随机端口后端、创建独立 DB/uploads/backups、加载 dist，设置 `LEDGER_WEB_E2E_ISOLATED=1` | **本轮和当前单主环境约定下不运行**；不能因是历史官方脚本就另开账本实例 |
| `ledger-flow.e2e.ts:8` 等历史套件 | 直接 init/login，浏览器或 request 做真实 CRUD；以下源码未见 `LEDGER_WEB_E2E_ISOLATED` 门禁：`ledger-flow`、`allpages-layout`、`analysis-flows`、`audit-repairs`、`list-loading-state`、`management-flows`、`populated-layout`、`reliability-state`、`stack-compatibility` | 禁止把它们随 `pnpm test:e2e` 一起指向主环境；这是“含直接 API 写入且缺该门禁”的静态列表，不是假定其它 suite 全部安全 |
| `debt-workflows.e2e.ts:6`、`inventory.e2e.ts:31`、`inventory-boundaries.e2e.ts` | 需要 isolated 标记；物品套件还拒绝 30550；会真实创建/更新/归档或在 `route.fetch()` 后故意丢响应 | 这些是财务/库存写入证据入口，不属于当前可直接重跑的主环境只读回归；不能伪造标记绕过门禁 |

`financeFixture` 不是完整后端契约：通用预算响应没有版本 metadata，交易示例没有编辑 `edit_version`，通用 debt capabilities 没有 `reminder_spending_policy_version`，`managed_accounts` 示例值也不同于真实 capability handler。专项测试会自行覆盖部分字段。迁移后不能只凭通用 fixture 的展示通过就宣称保存、兼容降级和冲突流程正确；应对照 `web/src/api/{budget,transaction,debt,reminder}.ts`、`backend/internal/handler/debt.go` 以及专项测试。

现有独立源码检查还有 `web/scripts/{verify-loading.mjs,loading-contract.mjs,verify-deferred-attachment-delete.mjs}`：分别依赖路由懒加载/构建 manifest、固定文件中的附件延后删除约定。搬迁源码时须一起调整这些检查的文件入口和契约表达，不能删掉检查绕过失败。本次未执行。

## 跨模块耦合与迁移验收重点

1. **同一写入可能影响多屏。** `web/src/composables/useLedgerMutation.ts:7` 列出 11 类消费者；实际页面 watchers、首页可选请求和 `NetWorthPanel` 也依赖它。迁移时核对通知点与订阅点，而非只测当前列表刷新。该单测验证 revision 通知，不独立证明每个真实页面已订阅。
2. **多入口记账共享草稿。** Layout/Home/Transactions 均装配 `TransactionDialog`；新建草稿为同 owner/apiBase 的单槽，不能为每个入口各建 key 或清理别处草稿。恢复后保留原 key、payload、attempt、草稿 revision、附件字节及原编辑版本；坏记录/未来版本继续阻止盲写。
3. **负债 UI 挂载生命周期有业务含义。** `web/src/views/DebtManagementView.vue:33` 用 `v-show` 保留两个子视图，避免切换时遗忘未确认付款。`/debt` 重定向须保留 account/operation 上下文；`operation_id` 会优先进入计划凭证。不能只迁按钮和列表而改变卸载、重放、旧提醒与 managed 账户的边界。
4. **URL 与阅读位置是可观察契约。** 明细筛选/来源由 `transactionListParams.ts`、`modules/transactions/drilldown.ts` 编解码；统计/预算/家庭月份走 URL；库存 query 有 `view/q/category_id/location/archived/expiry`。统计书签由 Layout provide，读 `.workspace-content` 及分类行 DOM，见 `web/src/modules/statistics/useStatisticsReadingPosition.ts:31`、`:67`。壳层或路由替换后须验证返回同月同分类、等新数据成功再恢复、换会话和主动滚动取消。
5. **金额语义不能因 DTO/选择器统一而丢失。** 普通流水/CSV/账户变动使用实际金额，消费统计下钻使用 `spending_amount`；未知是 null，不补零；旧付款不自动重算。`web/src/modules/transactions/spending.ts`、`components/home/readModels.ts`、`modules/budgets/coverage.ts`、`api/netWorth.ts` 是关键读模型边界。预算重叠范围不相加，账户净值与待核对的扩展净值分开。
6. **预算与恢复有专属状态机。** `web/src/modules/budgets/useBudgetEditor.ts:67` 的 pendingRequest 只活在编辑实例，不能描述成已持久化；服务端版本/月份信息缺失阻止新版本保存。恢复有 `unknown/not_committed/committed_pending/completed` 四态，仅 `not_committed` 或 `completed` 能经明确确认后清理本地记录；未知结果只查状态，不重新上传。两者不可并入“失败后通用重试”。
7. **附件与公共 UI 是联动验收项。** 编辑先改引用，成功后才逐个清旧附件；每步核对提交会话，见 `web/src/utils/attachmentCleanup.ts:26`、`components/TransactionDialog.vue`。`AppDialog` 的模块级面板栈、body Teleport、inert/滚动锁、可取消 Escape 和还焦点，见 `web/src/components/ui/AppDialog.vue:3`、`:29`、`:87`；页面脚本 harness 不覆盖这些真实 DOM 语义。共享样式入口是 `web/src/assets/main.css`，首页/库存/AI 还含各自样式与页面 scoped 样式。

## 主代理可直接接续的检查顺序

1. 基础设施接线后，先保留并运行请求、认证队列/代际、URL 编解码、持久化草稿、创建与还款确认、恢复状态机的对应单测；本次只提供入口，不把历史绿色结果沿用为迁移结果。
2. 各业务切片按表对照路由、读模型、写入原身份、失败后重开与跨模块刷新；优先覆盖“服务端已提交但客户端丢响应”和“原编辑版本已变”的流程。
3. 浏览器阶段只复用既有 30550，逐个选择已核验的拦截 fixture，覆盖主页面/新 tab/context/API 全部实际请求入口；不要启用历史独立 runner 或全量真实写入套件。HMR、产物回放和真实后端契约分别报告。
4. P0 到此交付；本文件以外未写入。运行状态、HMR 采纳、真实 Go API 结果、真实存储/浏览器行为及本轮测试通过情况均**未验证**。
