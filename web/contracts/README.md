# Web P1：OpenAPI 3.1 + Orval 契约切片

本目录发布当前工作区的 HTTP wire 契约。核实日期为 **2026-11-04**，不是某个已发布后端版本的兼容承诺。

当前覆盖 `/api/v1` 下 **110 条路径、147 个 HTTP 操作、261 个 schema**，包含当前 router 注册的全部 146 个业务/客户端操作及 1 个运维 health probe。account-logs、auth、setup、debt、net-worth、reminders、statistics、backup archive、notifications、lendings、system、api-tokens、ai 均已补齐。

本目录负责契约与生成层；消费适配器位于 `src/modules/`，HTTP/session 位于 `src/platform/`。**生成完成不代表页面已验收**，下方 P1 初次交付的实测记录不作为当前模块集成状态。本切片不生成 Query hooks、业务命令或缓存。

本次按实时文件静态核对：OpenAPI 的 **110 条路径、147 个操作、261 个 schema** 与当前计数一致；147 个操作与 Go 路由注册集合双向匹配，生成客户端包含全部 147 个同名操作函数。本次仅修正文档目录引用，没有执行生成器、测试或运行时验收。

## 文件与生成入口

| 文件 | 用途 |
| --- | --- |
| [openapi.json](./openapi.json) | 可由标准 OpenAPI 工具消费的唯一契约源；OpenAPI 3.1.0 |
| [OPERATIONS.md](./OPERATIONS.md) | 旧包装方法 → generated 操作名称简表、兼容方法及接入签名差异 |
| [orval.config.ts](../orval.config.ts) | 固定 Axios functions client、共享 mutator、相对 URL、DTO 输出及无文件头配置 |
| [generated/ledger.ts](../src/contracts/generated/ledger.ts) | 生成的请求函数 |
| [generated/model/index.ts](../src/contracts/generated/model/index.ts) | 生成的 DTO、参数与响应类型统一出口 |
| [verify-contracts.mjs](../scripts/verify-contracts.mjs) | 在新建临时目录生成并逐字节比较；不覆盖或删除当前文件 |
| [openapi.test.ts](../src/contracts/openapi.test.ts) | 路径、query、金额、nullable、恢复状态及请求身份的 JSON Schema 回归 |
| [backend-models.test.ts](../src/contracts/backend-models.test.ts) | 69 个直接 Go struct 映射及 2 个组合 archive 行映射的静态核对：公开 JSON 字段、omitempty、金额与 null |
| [coverage.test.ts](../src/contracts/coverage.test.ts) | 静态解析当前普通、debt、inventory 路由注册，与已发布方法/路径做双向集合比较 |
| [expanded-openapi.test.ts](../src/contracts/expanded-openapi.test.ts) | 能力版本、付款/撤销 key、净值 hash/revision、Cookie headers、AI、年度、archive、health 及完整 fixture 的 schema 回归 |
| [expanded-client.test.ts](../src/contracts/expanded-client.test.ts) | 真实 mutator + SessionPort + 内存 adapter：认证 headers、原 key、account-logs 分页、净值 null、AI 字符串及 raw archive |
| [client.test.ts](../src/contracts/client.test.ts) | 生成函数经过真实 Axios 序列化与内存 adapter 的边界测试 |
| [real-client.test.ts](../src/contracts/real-client.test.ts) | 生成函数经过真实 `generatedRequest`、HTTP client 与绑定的 SessionPort；仅替换网络 adapter |
| [types.test.ts](../src/contracts/types.test.ts) | 随独立 TypeScript 检查执行的 DTO / 函数签名断言 |
| [verify.test.ts](../src/contracts/verify.test.ts) | 一致性比较对 changed / missing / unexpected 文件的非破坏性回归 |
| [vitest.config.ts](../src/contracts/vitest.config.ts)、[tsconfig.json](../src/contracts/tsconfig.json) | 只检查本切片的入口 |

从仓库根目录执行：

```sh
pnpm --dir web run contracts:generate
pnpm --dir web test src/contracts
pnpm --dir web exec vitest run --config src/contracts/vitest.config.ts
pnpm --dir web exec tsc --noEmit -p src/contracts/tsconfig.json
pnpm --dir web run verify:contracts
```

已安装的工具基线是 Node 26.12.0、TypeScript 6.0.3、Orval 8.46.0。本批没有修改 package 或锁文件。生成结果不包含时间戳；`override.header: false` 关闭 Orval 自动文件头，schema 的字段说明仍可生成 JSDoc。

生成器使用 `clean: false`。一致性检查会把多余文件报为 `unexpected`，不会自动删除它们。修改契约后应重新生成并检查差异；不要手改生成源码。移除 DTO 或枚举时，Orval 还可能保留旧文件及其 index 导出；应对照临时生成差异，仅移除确认属于本次退役的生成文件和导出，不能批量清空目录或删除用户文件。

## 已核实覆盖

所有普通路由以 [handler.go](../../backend/internal/handler/handler.go) 为注册依据；物品与分期路由额外对照各自的 `RegisterRoutes`。

| 模块 | 操作数 | 请求与响应核实入口 |
| --- | ---: | --- |
| accounts | 8 | `src/modules/accounts/api.ts`；`handler/account.go`、`service/account.go`、`model/models.go` |
| categories | 5 | `src/modules/classification/categoryApi.ts`；`handler/category.go`、`service/category.go`、`model/models.go` |
| tags | 5 | `src/modules/classification/tagApi.ts`；`handler/tag.go`、`service/tag.go`、`model/models.go` |
| transactions | 7 | `src/modules/transactions/api.ts`；`handler/transaction.go`、`service/transaction.go`、`service/transaction_edit.go`、`service/transaction_delete.go`、`model/models.go`、`repository/transaction_filter.go` |
| templates | 4 | `src/modules/transactions/templateApi.ts`；`handler/template.go`、`service/template.go`、`model/models.go` |
| budgets | 6 | `src/modules/budgets/api.ts`；`handler/budget.go`、`service/budget.go`、`service/budget_revision.go`、`service/budget_revision_money.go`、`model/budget_revision.go`、`repository/budget_revision.go` |
| family | 6 | `src/modules/family/api.ts`；`handler/family.go`、`service/family_member.go`、`model/family_member.go` |
| restore | 2 | `src/platform/http/restoreResult.ts`；`handler/backup.go`、`service/backup_restore_operation.go` |
| uploads | 5 | `src/modules/transactions/fileApi.ts`、`src/modules/identity/profileApi.ts`；`handler/upload.go`、`service/upload.go` |
| inventory | 9 | `src/modules/inventory/api.ts`；`handler/inventory.go`、`service/inventory.go`、`model/inventory.go` |
| imports | 7 | `src/modules/data-tools/importApi.ts`；`handler/transaction_import.go`、`service/transaction_import.go` |
| exports | 3 | `src/modules/data-tools/exportApi.ts`、`src/modules/statistics/api.ts`；`handler/export.go`、`service/export.go` |
| backup-settings | 4 | `src/modules/data-tools/backupApi.ts`；`handler/backup.go`、`service/backup_scheduler.go` |
| auth | 9 | `src/platform/session/api.ts`、`src/modules/identity/profileApi.ts`；`handler/auth.go`、`service/auth.go`、`middleware/middleware.go` |
| setup | 3 | `src/modules/identity/setupApi.ts`；`handler/setup.go`（包含数据库摘要、setup access 和配置写入语义） |
| debt | 11 | `src/modules/liabilities/debtApi.ts`；`handler/debt.go`、`service/debt.go`、`service/debt_payment.go`、`model/debt.go` |
| net-worth | 2 | `src/modules/net-worth/api.ts`；`handler/net_worth.go`、`service/net_worth.go`、`model/net_worth.go` |
| reminders | 8 | `src/modules/liabilities/reminderApi.ts`；`handler/reminder.go`、`service/reminder.go`、`model/models.go`、`model/reminder_spending.go` |
| statistics | 4 | `src/modules/statistics/api.ts`；`handler/statistics.go`、`service/statistics.go`、交易 repository 的消费统计口径 |
| backup archive | 1 | `src/modules/data-tools/backupApi.ts`；`handler/backup.go`、`service/backup.go`、`service/backup_codec.go`、`service/backup_import_dedup.go`、`service/backup_spending.go`、`service/backup_inventory.go`、`service/backup_budget_net.go` |
| notifications | 6 | `src/modules/settings/notificationApi.ts`；`handler/notification.go`、`service/notification.go`、`model/models.go` |
| lendings | 9 | `src/modules/liabilities/lendingApi.ts`；`handler/lending.go`、`service/lending.go`、`model/models.go` |
| system | 4 | `src/modules/settings/systemApi.ts`；`handler/system.go`、`service/system.go` |
| account-logs | 2 | `src/modules/accounts/logApi.ts`；`handler/account_log.go`、`service/account_log.go`、`repository/account_log.go`、`model/models.go` |
| api-tokens | 3 | `src/modules/identity/tokenApi.ts`；`handler/api_token.go`、`service/api_token.go` |
| ai | 13 | `src/modules/ai/api.ts`；`handler/ai.go`、`service/ai_provider.go`、`service/ai_report.go`、`service/ai_report_recovery.go`、`service/ai_report_scheduler.go` |
| health（非 Web UI） | 1 | `handler/health.go`、`service/health.go`；准确表达 200 与带诊断 data 的 503 |

表中 Web 路径相对 `web/`，Go 路径相对 `backend/internal/`。核实使用当前含 WIP 的源码，没有重置、覆盖后端或修改 Flutter 契约。

表中模块文件是契约核对的实现入口；跨模块消费者通过相应模块的 `index.ts` 公开入口导入。例如首页复用负债汇总 Query options：

```ts
import { liabilityQueries } from '@/modules/liabilities'
import { currentQueryIdentity } from '@/platform/query'

const reminderSummaryOptions = liabilityQueries.reminderSummary(currentQueryIdentity())
```

负债页面实际位于 `src/modules/liabilities/pages/`，交易页面位于 `src/modules/transactions/`；平台传输由 `src/platform/http/client.ts` 和 `src/platform/http/generatedRequest.ts` 提供。

## Wire 与接入边界

`servers[0].url` 表达公开 API 根路径 `/api/v1`。生成配置的 `baseUrl: ''` 保持函数 URL 为 `/accounts` 等相对路径，真实 HTTP client 的 Axios `baseURL` 负责添加一次 `/api/v1`。路径标识符启用 URL 编码。

生成函数统一引用：

```ts
import { generatedRequest } from '@/platform/http/generatedRequest'
```

此 mutator 由平台层维护，签名为：

```ts
generatedRequest<T>(
  config: AxiosRequestConfig,
  options?: AxiosRequestConfig
): Promise<T>
```

它返回 Axios 的 `response.data`，即原始 wire body。普通 JSON 成功返回 `{ code: 0, message, data }`；无 payload 的成功响应通常省略 `data`。因此 `getAccount()` 返回 `AccountResponse`，不是已经解包的 `Account`。生成层不做金额转换、日期转换、默认值补全或领域映射。

每个函数保留独立的 Axios options 参数，调用方可传 `signal`、adapter、超时和上传进度回调。multipart 函数先构建 `FormData`，随后通过同一个 mutator 发出。附件/CSV 下载函数设置 `responseType: 'blob'` 并返回 `Blob`；生成层不创建 object URL 或自动下载到磁盘。`createBackup` 另行返回 raw JSON `BackupArchive`，不能套用普通 envelope 或 Blob 类型。

HTTP/business error 的处理仍属于共享 HTTP 层。响应 schema 描述错误 wire payload，但 Promise 的 TypeScript 成功返回类型并不编码 rejection 类型。

## 特别核对的兼容细节

- **金额**：`Money` 是 decimal JSON `number`；没有改成 cents DTO、字符串或 `bigint`。预算修订金额另外表达非负及 0.01 精度限制。
- **nullable 与省略**：账户日期、账单日、信用额度等公开模型字段保留 `null`；修改账户时缺省字段保留原值，显式 `null` 清空可清除字段。`name` 不接受 null。Go `omitempty` 字段保留可选性。
- **交易**：`category_id`、`to_account_id` 保留 nullable。`images`、`tags` 继续是存储 JSON 的字符串。嵌套账户和分类按后端完整公开模型描述，不沿用旧 Web 的局部 Pick。列表、详情、模板应用响应分别建模，详情才要求 `edit_version`。
- **并发确认**：交易更新、附件更新、单笔删除要求 `expected_revision`；批量删除要求 `expected_revisions` 映射。HTTP 428/409 不转成成功 DTO。单笔 DELETE 的版本放在 JSON body 中。
- **幂等**：账户/交易创建保留 `idempotency_key`；模板应用的后端实际要求该字段，并返回 HTTP 201 的 transaction model。契约没有沿用旧 Web 接口中模板幂等键可选的错误假设。
- **预算**：区分旧设置接口返回的 `BudgetRecord`、月份解析的 `BudgetItem` 和 `BudgetRevision`。未知或未生效口径的额度、剩余、百分比等保留 null，月份 metadata 和服务器时区依据完整保留。已进入修订模式的 scope 不通过旧接口绕过 40917。
- **家庭**：创建请求只描述后端接收的姓名、关系、头像、颜色；默认成员、启用和排序属于更新请求。更新的头像缺省/null 保留，空字符串清除引用。汇总与统计包含 `month`、`period` query 和 `period`、`label` 响应字段。
- **物品**：创建的 `request_id`、更新及分类删除的 numeric `version` 均保留。inventory 请求禁止未知属性；日期空字符串、nullable 分类/外观、版本范围不丢失。分类删除用 JSON DELETE body `{ version }`。
- **上传列表**：`data.files` 是路径字符串数组，不是上传 metadata 数组；已存在的空目录可能返回 null。列表 `category` 允许服务端验证通过的安全路径段，不能复用 `POST /upload` 的三种上传分类枚举。上传结果本身则包含 `id`、`filename`、`path`、`url`、`size`、`mime_type`。
- **下载**：附件是 `application/octet-stream`，交易 CSV 是原始 `text/csv` bytes，二者均没有 JSON success envelope。
- **恢复**：保留 `unknown / not_committed / committed_pending / completed` 四状态、`X-Restore-Operation-ID`、warnings 和可选 `pre_restore_backup`。非 2xx 错误也可能携带已提交状态；不能依据 HTTP 失败直接创建新操作或盲重试。真实平台 client 的安全错误 `restoreResult` 已通过四状态表征测试。
- **债务与付款**：能力为 `contract_version: 1`、`reminder_spending_policy_version: 1`，`backup_version` 广告值仍是后端实际的 `2.5`，不冒充当前 archive 最新版本。付款、利息、分配、撤销均保留原 `idempotency_key`；撤销 body 只有该 key，不能向其发明 version。Reminder version 1 的账户、拆分与统计模式由 service 校验，模式缺省有继承/default 语义，Web 能力门禁属于 adapter。
- **净值**：`extended_net_worth`、未知候选金额为 null；`decision_revision` / `expected_revision` 为 number，`source_revision` / `represented_by_revision` 为不同的来源/目标 hash。不能将未知金额补 0 或把 hash 当 numeric revision。
- **认证**：浏览器 cookie 与原生 JSON refresh token 双模式共存。`X-Refresh-Token-Mode: cookie`、`X-CSRF-Token`、setup header 及 token response headers 有显式定义；Cookie/Origin 由浏览器控制，契约测试不证明真实浏览器 Cookie/CSRF 流程已经验证。
- **account-logs**：两个 GET 均返回 `{ code, message, data: { list, total, page, page_size } }`，默认 page=1、page_size=50，大小越界回落 50。所有账户列表预加载 `account`，单账户路由不要求该关联。包含债务 delta 与省略的 nullable ID 指针，日志类型不错误收窄成旧 Web 的六项枚举。
- **年度 report**：`GET /export/report/yearly` 是服务端本地自然年的消费统计，不创建 AI 报告。固定 12 个具名月份，月平均分母为 12，日平均分母为活跃天数；空 top 分类返回 `[]`。沿用 repository 对系统/债务本金/借贷流水的排除及 version 1 `spending_amount` 口径。
- **AI 副作用**：report generation 持久化并调用外部 provider，失败也可能留下记录，不能自动重试。report list/get 读取前可能恢复中断的 inactive running/pending 记录为 failed；description 和 `x-side-effects` 已标注。`snapshot_json` / `content_json` 保持字符串。Provider list 本身只读，不错误标注加密迁移。
- **备份 GET**：生成归档持有附件 storage write barrier，阻塞上传、元数据修改、删除和 GC，读取软删除财务记录与附件并核验完整性及限额；该 GET 不直接运行 GC，也不保存自动备份文件。返回 raw JSON 和下载响应头，禁止被当成普通纯读取预取/自动重试。
- **archive 专用 DTO**：当前 exporter 产出 2.8–2.11，单独定义 tombstone、import fingerprint、spending fields、repayment hashes、inventory、budget revision、net-worth decision 的归档行，不能直接复用业务模型导致关联或秘密泄漏。`attachments: null` 表示未包含文件数据，`[]` 是权威空清单；inventory 缺省不能解释为清空目标。该 response schema 不替代后端对恢复文件的跨行一致性校验。
- **通知与 token**：通知 response 不公开 webhook 地址/secret/SMTP password；update 与测试请求仍准确列出可写字段及保留原 secret 的条件。API token 创建才返回完整 token，列表只返回前缀/元数据，日期保留 null。

Orval 8.46.0 对已知空对象请求的 TypeScript 生成存在边界：`initializeInventory` 的输入被生成为带 `unknown` 值的字典，而 OpenAPI schema 明确要求无属性的 `{}`。这不是未核实 payload 的占位；当前唯一此类请求应传 `{}`，服务端仍做严格检查。其他业务 payload 均有明确字段。

## 验证证据与限制

首次实现前，51 项契约测试和 12 项生成函数测试分别因契约/生成产物缺失而失败；一致性检查的 2 项测试也先因功能缺失失败。上传列表的路径数组与安全分类回归均额外观察到 schema 不匹配失败后修正。

补齐阶段的路由/schema/client 新增测试先于新实现，已经观察到缺少 75 个操作、模型及生成函数的失败；health 缺项也先观察到精确的集合差异与缺 schema 失败。年度数组长度检查在补上 12 项约束前失败。付款/撤销原 key、能力版本、净值 nullable/hash/revision、Cookie headers、AI 字符串和 raw archive 均有针对性回归。原 71 个 operationId 保持稳定；年度月份约束修正没有改变原 TypeScript 数组类型。

Go 模型字段、类型签名、完整 wire fixture 和真实共享 HTTP 链路的补充检查属于表征/集成验证，没有把既有平台修复伪称为本切片的 RED-GREEN。`client.test.ts` 仅在该测试文件内替换 mutator；`real-client.test.ts` 与 `expanded-client.test.ts` 使用真实 mutator、client 与 `bindSessionPort`，只把网络 adapter 替换成内存响应。两组均不启动服务、不读取或写入 Demo 数据。

真实链路已覆盖 DELETE body、wire envelope、`axios.isCancel` / `ERR_CANCELED`、取消不清除会话、multipart 文件/signal/progress、Blob 下载、account-logs 分页、净值 null 及四种恢复错误结果的安全保留。完整页面流程、真实网络、真实 Cookie/CSRF/续期及 Flutter 端没有在本分片执行。静态路由集合比较与 Go 字段检查不构成 Handler 端到端验证。

P1 初次交付的实测结果（历史记录，本次未重跑）：

| 检查 | 结果 |
| --- | --- |
| `pnpm --dir web run contracts:generate` | Orval 8.46.0 成功生成 |
| `pnpm --dir web test src/contracts --reporter=dot` | 根配置 9 个文件，177 通过、1 失败（raw backup 平台集成缺口） |
| `pnpm --dir web exec vitest run --config src/contracts/vitest.config.ts --reporter=dot` | 独立配置 9 个文件，177 通过、1 失败（同一 raw backup 缺口） |
| `pnpm --dir web exec tsc --noEmit -p src/contracts/tsconfig.json` | 退出码 0 |
| `pnpm --dir web run verify:contracts` | 357 个文件逐字节一致；当前文件只读 |

上传分类修正后的首次一致性检查正确报告了退役枚举和残留 index 导出；仅移除了本批创建的退役生成产物后，上述检查通过。本批完成了作者自审，未执行独立代理审查、全量 build 或全量测试。

P1 初次交付曾复现 raw backup 集成缺口：当时平台成功拦截器拒绝实际无 envelope 的 `GET /backup`，`expanded-client.test.ts` 因此失败。当前 `src/platform/http/client.ts` 已有该响应的专用返回分支；这是本次静态读取确认的实现，当前测试结果以主代理的实测记录为准。`createBackup` 继续保留 raw `BackupArchive` response，不能把 fixture 补上假 `code: 0`、把 JSON schema 伪标 binary，或吞掉失败来宣称通过。

调用方接入仍有风险：现有 wrapper 常返回已解包业务 DTO，而新 client 返回 wire envelope；需逐个 adapter 按业务语义校验和映射，不能只替换 import。恢复调用方须消费安全 outcome 并维护原 operation ID；AI/backup 的副作用不能被 Query 自动预取或重试放大。

## 覆盖缺口与范围外项

当前 `/api/v1` 路由注册的遗漏数为 **0**；包括 account-logs 两条 HTTP 和非 Web UI 的 health。该结论来自当前源码静态集合比较，不代表向运行中的后端逐个发请求。

`backend/cmd/server/main.go` 的站点静态资源/SPA fallback、公开头像与受保护的 `/uploads/*filepath` 文件投递、条件启用的 `/metrics`，以及第三方 Iconify 请求不属于这里以 `/api/v1` 为服务器根的业务 API 契约，没有把它们伪造为同一生成客户端的相对 API 路径。文件的业务上传/下载接口 `/upload*` 已完整包含。

模块消费整合及真实网络/页面/浏览器 Cookie/CSRF/恢复等运行时验收以主代理的当前记录为准；本文的静态核对与 P1 历史实测不能替代这些结果。没有通过补 `unknown` DTO 填充未核实业务 payload；唯一已知空对象生成边界在前文注明。
