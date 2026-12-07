# 旧包装与 generated 操作名称映射

核对时间：2026-11-04。所有 generated 函数均从 `@/contracts/generated/ledger` 导入，DTO 从 `@/contracts/generated/model` 导入。表内方法和 generated 名称按相同顺序对应；模块搬迁后仍沿用的包装名也列在这里。

**此表用于接入，不代表已完成消费迁移。** 包装器可能继续负责 wire 校验、解包、能力门禁、原 key 重试、文件保存等工作。不能只替换 import 并假定返回值相同。

| 包装对象 / 方法（顺序对应） | generated 操作名称（顺序对应） |
| --- | --- |
| `accountApi.getList / getById / create / update` | `listAccounts / getAccount / createAccount / updateAccount` |
| `accountApi.delete / archive / updateSort` | `deleteAccount / archiveAccount / sortAccounts` |
| `accountLogApi.getAll / getByAccountId` | `listAccountLogs / listAccountLogsByAccount` |
| `categoryApi.getList / getById / create / update / delete` | `listCategories / getCategory / createCategory / updateCategory / deleteCategory` |
| `tagApi.list / getById / create / update / delete` | `listTags / getTag / createTag / updateTag / deleteTag` |
| `transactionApi.getList / getById / create / update / delete / batchDelete` | `listTransactions / getTransaction / createTransaction / updateTransaction / deleteTransaction / batchDeleteTransactions` |
| `templateApi.list / create / delete / apply` | `listTemplates / createTemplate / deleteTemplate / applyTemplate` |
| `budgetApi.getList / getSummary / setRevision` | `listBudgets / getBudgetSummary / setBudgetRevision` |
| `budgetApi.setTotal / setCategory / delete` | `setTotalBudget / setCategoryBudget / deleteBudget` |
| `familyApi.listMembers / createMember / updateMember / deleteMember / getSummary / getStatistics` | `listFamilyMembers / createFamilyMember / updateFamilyMember / deleteFamilyMember / getFamilySummary / getFamilyStatistics` |
| `inventoryApi.list / initialize / create / update / addBatch / updateBatch` | `getInventory / initializeInventory / createInventoryItem / updateInventoryItem / createInventoryBatch / updateInventoryBatch` |
| `inventoryApi.createCategory / updateCategory / deleteCategory` | `createInventoryCategory / updateInventoryCategory / deleteInventoryCategory` |
| `debtApi.capabilities / plans / operations / details` | `getDebtCapabilities / listDebtPlans / listDebtOperations / getDebtOperation` |
| `debtApi.send` 的 `plan / payment / allocation / interest / reversal` | `createDebtPlan / payDebt / allocateDebtOperation / bookDebtInterest / reverseDebtOperation` |
| `reminderApi.getList / getById / create / update / delete / toggle / recordPayment / getDebtSummary` | `listReminders / getReminder / createReminder / updateReminder / deleteReminder / toggleReminder / recordReminderPayment / getReminderDebtSummary` |
| `lendingApi.list / getById / create / update / delete / recordRepayment / getRecords / getSummary` | `listLendings / getLending / createLending / updateLending / deleteLending / recordLendingRepayment / listLendingRecords / getLendingSummary` |
| `netWorthApi.current / decide` | `getNetWorth / decideNetWorth` |
| `statisticsApi.getOverview / getCategoryStats / getTrend / getAssetTrend` | `getStatisticsOverview / getCategoryStatistics / getStatisticsTrend / getAssetTrend` |
| `exportApi.downloadCSV / getYearlyReport / getAvailableYears` | `exportTransactionsCsv / getYearlyReport / getExportYears` |
| `reportApi.year / years` | `getYearlyReport / getExportYears` |
| `fileApi.upload / uploadAvatar / delete / previewObjectUrl / download` | `uploadFile / uploadAvatar / deleteFile / downloadFile / downloadFile` |
| `transactionImportApi.preview / get / recent / list / validate / commit / rollback` | `previewTransactionImport / getTransactionImport / getRecentTransactionImport / listTransactionImports / validateTransactionImport / commitTransactionImport / rollbackTransactionImport` |
| `backupApi.download / settings / files / save / trigger` | `createBackup / getAutoBackupSettings / listAutoBackups / updateAutoBackupSettings / triggerAutoBackup` |
| 恢复提交 / 查询原操作状态（恢复对话框 / store） | `restoreBackup / getRestoreStatus` |
| `authApi.getStatus / init / login / refresh / logout / changePassword` | `getAuthStatus / initializeAuth / login / refreshAuth / logout / changePassword` |
| `authApi.getProfile / updateProfile`；`profileApi.get / update` | `getProfile / updateProfile` |
| `profileApi.uploadAvatar` | `uploadAvatar` |
| `setupApi.getStatus / testDatabase / applyDatabase` | `getSetupStatus / testSetupDatabase / applySetupDatabase` |
| `apiTokenApi.list / create / delete` | `listApiTokens / createApiToken / deleteApiToken` |
| `notificationApi.getSettings / updateSettings / testWecom / testDingtalk / testEmail / testWebhook` | `getNotificationSettings / updateNotificationSettings / testWecomNotification / testDingtalkNotification / testEmailNotification / testWebhookNotification` |
| `systemApi.getEntryPath / setEntryPath / generateEntryPath / disableEntryPath` | `getEntryPath / setEntryPath / generateEntryPath / disableEntryPath` |
| `aiApi.listProviderPresets / listProviders / createProvider / updateProvider / deleteProvider / testProvider` | `listAIProviderPresets / listAIProviders / createAIProvider / updateAIProvider / deleteAIProvider / testAIProvider` |
| `aiApi.listReports / getReport / generateReport / deleteReport` | `listAIReports / getAIReport / generateAIReport / deleteAIReport` |
| `aiApi.getScheduleSettings / updateScheduleSettings / triggerSchedule` | `getAIReportSchedule / updateAIReportSchedule / triggerAIReportSchedule` |

下列已注册操作没有上表中独立的常用包装，但一并生成：

| HTTP | generated 操作名称 | 备注 |
| --- | --- | --- |
| `PUT /accounts/{id}` | `replaceAccountMetadata` | 同 PATCH 的字段存在性语义，名称延续原切片，不是整对象替换 |
| `PUT /reminders/{id}` | `replaceReminderMetadata` | 同 PATCH，保留兼容方法 |
| `PUT /lendings/{id}` | `replaceLendingMetadata` | 同 PATCH，保留兼容方法 |
| `PATCH /transactions/{id}/attachments` | `updateTransactionAttachments` | `{ images, expected_revision }`，附件引用修改需要版本 |
| `GET /upload/list` | `listUploadedFiles` | `data.files` 是路径数组，可为 null |
| `GET /debt/plans/{id}` | `getDebtPlan` | 单个分期详情 |
| `POST /auth/verify-token` | `verifyApiToken` | 原生 API token 验证；Bearer header，无 JSON body |
| `GET /health` | `getHealth` | 运维 readiness probe，当前 Web UI 不调用；200 / 503 各有准确 wire schema |

## 签名与返回值适配

普通 JSON 成功返回完整 `{ code, message, data }`。列表可能直接在 `data` 中，也可能在 `data.list`、`data.files` 或 `data.years` 中；以对应 Response DTO 为准。普通 void 成功仍有 `code/message`，`data` 可以省略。

- `listAccountLogs(params?, options?)`、`listAccountLogsByAccount(id, params?, options?)` 保留分页字段；所有账户日志会预加载完整 `account`，单账户日志通常省略该关联。日志 `type` 不收窄成旧 Web 的六个值，须兼容实际 rollback / debt 日志类型。
- `deleteTransaction(id, { expected_revision }, options?)`、`deleteInventoryCategory(id, { version }, options?)` 把 JSON DELETE body 作为正式第二参数；附件删除则为 `deleteFile({ path }, options?)` 的 query。
- `batchDeleteTransactions({ ids, expected_revisions }, options?)` 不自动创建版本映射。
- multipart 输入用 `{ file, ...fields }`；生成函数负责 FormData，调用方不必再包装一层 FormData。最后的 options 仍支持 `signal` 和 `onUploadProgress`。
- `downloadFile`、`exportTransactionsCsv` 返回原始 `Blob`，下载/预览的 object URL 和 DOM 操作属于调用方。
- `createBackup(options?)` 的默认返回值是 raw `BackupArchive`，无 envelope、不是 Blob。若界面需要 Blob，须由 adapter 明确选择文件下载策略并保持类型一致；不能把 `BackupArchive` 类型断言成 Blob。真实平台能否接受 raw JSON 由 `expanded-client.test.ts` 验证，不能通过替换 mutator 隐藏失败。
- `restoreBackup({ file }, { 'X-Restore-Operation-ID': originalId }, options?)`；失败仍须检查安全错误中的恢复 outcome，并复用原操作 ID。
- `login(body, headers?, options?)`、`initializeAuth(body, headers?, options?)`、`refreshAuth(body?, headers?, options?)`、`logout(headers?, options?)` 有专门的 header 参数。浏览器模式显式传 `'X-Refresh-Token-Mode': 'cookie'`；刷新/退出遵循 CSRF/Origin 策略，静默 bootstrap 的平台 header 放最后的 Axios options。带 header 参数的函数不要把 options 放错位置。
- `debtApi.send` 分派后仍须把调用方的原 `key` 写入 `idempotency_key`，按相同目标和 payload 重试；撤销是 `reverseDebtOperation(originalOperationId, { idempotency_key: originalReverseKey }, options?)`。请求未发明 `version` 字段，服务端返回模型中的 `version` 保持 numeric。
- 净值命令保留 numeric `expected_revision`（0 表示无旧决定），来源 `source_revision` 与目标 `represented_by_revision` 是不同 hash；读取未知金额保留 null，不能补 0。
- AI provider test / report generation 的既有 15 秒 / 60 秒超时由最后的 options 传入；生成层不自动重试或设置业务超时。

原 71 个 operationId 保持稳定。本轮新增 76 个操作（含 health），没有重命名旧 operation。年度报表新增准确的 12 月数组约束，DTO TypeScript 仍为原数组；新增字段和副作用说明不改变后端或 Flutter。
