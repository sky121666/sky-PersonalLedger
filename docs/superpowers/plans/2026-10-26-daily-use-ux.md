# 日常使用体验收敛实施计划

> 当前规则（2026-10-28）：已按用户决定取消 Web 全站体积硬上限和体积报告，改为[按需加载与缓存检查](../../development/web-loading.md)；下文包体数字及旧门禁结论仅保留为历史记录，不继续约束新功能。

> **给后续执行者：** 先读配套Spec，沿用当前工作区及WIP；可采用engineering-executing-plans逐批执行。执行状态见下方批次记录；勾选以本次证据为准。计划文件不提供实施、数据库、Git或部署授权；用户批准某批后才进入相应修改范围。

**Goal：** 保留现有主题和财务可靠性，将查账、记账、导航和轻物品整理为低维护、可恢复、桌面手机一致的日常流程。

**Architecture：** 复用FinancePage/AppDialog/OptionPicker/ActionMenu与现有请求及偏好机制。前端按任务整理，明细增加兼容的只读筛选契约；库存沿用既有批次version，不引入通用CMS、工作流引擎或新库存模型。

**Tech Stack：** 当前package声明为Vue 3.5.44、Router 5.4.0、Pinia 4.1.0、TypeScript 6.0.3、Tailwind 4.3.3、Vite 8.3.4、Lucide 1.57.0；Node要求`>=26.12.0 <27`、pnpm 12.11.2。Go/Gin/GORM/SQLite与现有测试体系保留。这是本次源码记录，不是“全栈已为最新”声明，不进行依赖升级。

**Spec：** [日常使用体验收敛方案](../specs/2026-10-26-daily-use-ux.md)。

## 1. 基线与全局约束

- 分支`codex/web-finance-reliability`，HEAD `074d8b0a545c7dac90ee5fea37c7bd857432154a`；实施时重新核对，不假设分支一直不变。
- 保留全部既有WIP，包括物品接入、备份兼容、导航及开发环境文档。不reset、不覆盖整文件、不自动合并同名分类，不清理Demo记录。
- 唯一开发链：Vite `127.0.0.1:30550` → Go `30551`，按 [开发预览约定](../../development/dev-preview.md)；不另起预览端口/容器/数据库。修改Web用HMR；必要后端重启必须替换同30551实例，沿用当前配置，不双开。
- 首页不重新排版；全局样式的外溢影响必须回归首页。保留蓝色、纯色背景、居中宽度、账户材质、主题偏好和钉住顺序。
- 此计划无需数据库结构迁移。只读API扩展、恢复交互、库存写入动作分别在任务中明确范围；实施前授权须覆盖对应契约或行为，不因文档存在自动获得授权。
- 最初规划轮仅编写文档。2026-10-26 用户已授权开始A批实施与验证；沿用唯一HMR服务，不调用AI，不使用真实密钥，不生成账单截图到公开PR。
- 不自动暂存、提交、推送、合并、打标签或部署。旧PR/CI结果不能覆盖未来改动。

## 2. 分批交付与依赖

| 批次 | 任务 | 用户能验收的结果 | 必要性 / 主要代价 |
|---|---|---|---|
| A：先看得清 | T0–T2 | 金额不拆、文字清楚、标题一致、导航用起来干净 | 最高；公共样式需全站回归，不改财务逻辑 |
| B：再查得准 | T3–T4 | 账户/分类/成员/标签可找，统计预算点进明细对得上 | 高；需新增只读API契约和查询测试 |
| C：记得快 | T5–T6 | 记账表单更轻，模板可预填，账户/分类/空状态更紧凑 | 高；不能误选账户、替换历史分类或绕过幂等 |
| D：复杂功能不压人 | T7–T8 | 负债操作有上下文，AI阅读有主次，设置与恢复更明确 | 中；不得趁UI调整改变余额、生成或恢复业务 |
| E：物品用得起来 | T9 | 无需初始化分类也能添加，状态快捷改且可撤销，图标失败不阻断 | 高但依赖物品WIP；必须验证批次并发保护 |
| F：整体交付 | T10 | 全路由/三浏览器/跨端证据，明确已验与未验 | 必需；不拿旧绿灯和截图代替本次结果 |

```mermaid
flowchart LR
  A[T0 基线] --> B[T1 可读性]
  B --> C[T2 标题和导航]
  C --> D[T3 只读查询契约]
  D --> E[T4 下钻闭环]
  C --> F[T5 快捷记账]
  C --> G[T6 清单和空态]
  E --> H[T7 负债和AI展示]
  C --> I[T8 设置和恢复确认]
  C --> J[T9 轻物品]
  F --> K[T10 整体验收]
  G --> K
  H --> K
  I --> K
  J --> K
```

推荐按A→B→C→D→E→F推进；T3若尚未获API扩展授权，不阻塞纯UI任务。阶段之间以可验收结果为边界，不预设工期，不并行修改同一公共组件。

## A批执行记录（2026-10-26）

T0–T2的UI实施与定向交互验收已完成；B–F未实施。**这不代表全量交付或达到提交/合并标准：现有构建体积门禁仍超限。**

- 保留开始时全部WIP；不修改后端、API、数据库、依赖或启动配置。仍为Vite30550→Go30551，同一进程热更新，无新增预览。
- 负债概览金额单行、窄屏换整组；辅助文字语义色；取消浏览器禁止缩放。页头小图标、一级页无返回上一页、外观返回设置、设置页主标题一致。
- 正常菜单按功能分组，编辑模式才出现钉住/排序。旧偏好结构和top5/mobile4规则保留；账户流水独立高亮。保存失败保留原顺序，支持基于最新偏好重试/取消。
- Web单测475/475，build/typecheck通过；本批浏览器14个用例×三浏览器=42/42，零失败/重试/flaky/skip；补充仅文字200%放大3/3。16个页面头部+首页样式回归，320/390/1440、明暗、top/rail/mobile、键盘、容量、取消、刷新回读、存储失败及并发偏好覆盖。
- 为遵守单栈/不写账本要求，增加`web/e2e/daily-use-readonly.e2e.ts`，使用现有Playwright、拦截全部API合成响应；不用会初始化/写库的现有集成用例直连主程序。旧workspace-navigation用例已适配入口/文案，未在主账本上运行；其真实集成回归留到CI/T10。
- 构建前态快照实测1,006,462字节；本批最终1,007,669字节，净增加1,207字节。门禁1,000,000未调整。gzip/单JS/单CSS/HTML均在阈值内。不能以旧CI绿灯覆盖此未提交工作区；后续提交前需解决整体包体超限。
- 证据：`/Users/sky/.codex/visualizations/2026/10/26/ux-batch-a/VERIFICATION.md`。其中逐项说明范围、前后测试、截图、限制与回退方式。

## 3. Review Focus

| 容易遗漏的情形 | 应有行为 | 责任任务 |
|---|---|---|
| 320px、负数、很长金额、200%文字 | 金额不截断、不拆数字，操作仍可达 | T1/T10 |
| 顶部/侧栏切换、超额钉住、直接访问子页 | 偏好不丢、一个高亮、返回目标确定 | T2 |
| 借贷本金/分期本金/系统调整/软删除/跨用户ID | 下钻与汇总同口径，无越权或重复统计 | T3/T4 |
| 100+交易、多页、跨月边界、空分类/成员 | 全量汇总准确；不是当前页求和 | T3/T4 |
| 同名分类、归档账户、模板覆盖草稿、提交超时 | 保留身份；不误记、不重复落账 | T5 |
| 0成员但有未归属支出、无结果与网络失败 | 不显示假零，不把错误说成空 | T6 |
| 旧提醒、新分期、AI无报告/旧报告/失败 | 不混余额、不藏失败、费用由用户触发 | T7 |
| 选恢复文件、取消、重复点击、真实预检缺失 | 确认前0次恢复请求；不伪造备份验证 | T8 |
| 多批次、未知状态、撤销时版本变化、图标远程失败 | 不批量清零、不覆盖新状态、不阻断添加 | T9 |
| E2E脚本自动初始化/写入、主环境与测试混用 | 拒绝直连主库写入；不绕过现有保护 | T0/T10 |

## 4. 实施任务

### T0：锁定本次改动与验证入口

**Files：** 阅读`AGENTS.md`、`docs/development/dev-preview.md`、`docs/plans/inventory-batch1.md`、`web/playwright.config.ts`、`scripts/verify-web-e2e.sh`、`.github/workflows/quality-gate.yml`；不修改启动配置。

**接口/产物：** 记录实际HEAD、工作区差异、30550/30551进程身份和使用的源目录，形成此次验收记录。旧物品计划中的“另开隔离预览”已被最新单栈约定取代，历史结果保留为历史证据。

- [x] 核对Git与已有未跟踪文件，记录本批前快照；有并发改动时只调整自己的范围。
- [x] 检查现有E2E是否会init/seed/POST/PUT/DELETE；区分主预览只读检查、浏览器拦截合成响应、进程内单测、既有CI真实写入回归。
- [x] 确认不需要第二套服务；不运行会启动临时后端的脚本来做普通页面审查。
- [x] 确认所选批次授权；给出本批文件、风险与验收记录位置，保留服务原状态。

**完成条件：** 能明确说出“浏览器看到的是哪份源码”；没有创建另一套预览。T0不是另造测试平台。

### T1：金额、文字与缩放修复

**Files：** 修改`web/src/views/DebtView.vue`、`web/src/views/AccountLogView.vue`、`web/src/assets/theme.css`、`web/src/assets/finance-pages.css`、`web/index.html`。扩展`web/e2e/ui-priority.e2e.ts`及`web/e2e/finance-polish.e2e.ts`。

**接口：** 复用现有主题变量；新增语义文字变量时只映射必要使用点，不全局替换全部gray类。不改变任何金额来源或格式精度。

- [x] 在现有测试增加320px负债长金额断言：同一个金额各字符处于同一行，完整内容可见；覆盖正负、大金额与放大场景，先证明当前拆行。
- [x] 把窄屏三列改为主要本金一行、辅助指标下一行；去掉金额`overflow-wrap:anywhere`，极长金额先转整行，不用小到不可读的字号解决。
- [x] 调整实际有效的辅助文字对比度，保持禁用/装饰区分；允许浏览器缩放。
- [x] 验证浅深主题、320/390/1440、200%文字、键盘和手机底部；截图人工检查，不只断言scrollWidth。
- [x] 记录对比度取样、前后截图和受影响测试；回归首页但不改其布局。

**验证：** 本地浏览器只读查看新源码；自动化改动先用该批定向用例在已有CI验证，最终纳入T10。此为低风险UI，但公共变量变化需覆盖全部页面。

### T2：统一标题与导航两种状态

**Files：** `web/src/components/ui/FinancePage.vue`、`web/src/assets/finance-pages.css`、`web/src/components/navigation/{catalog.ts,FunctionMenu.vue,WorkspaceHeader.vue,PinnedRail.vue,MobileNavigation.vue}`、相关页面FinancePage调用点；测试`catalog.test.ts`、`web/src/stores/workspacePreferences.test.ts`、`web/e2e/{workspace-navigation,page-headers}.e2e.ts`。

**接口：** 保留catalog NavigationId与持久化结构；`getActiveNavigationId(routeName)`只返回一个归属。FinancePage既有title/context/actions/back事件保留；默认文字页头，小图标可选。

- [x] 为`account-logs→account-logs`、`account-log-detail→accounts`及其他父子页补精确单测，证明现有重复activeFor问题。
- [x] 普通更多菜单按Spec分组；通过“编辑导航”切换钉住/排序/容量说明，不改变用户已保存顺序。
- [x] 容量沿top5/mobile4及既有侧栏规则；为首尾移动、容量溢出、取消、保存失败与重开加覆盖。
- [x] 页标题/返回位置/中文命名统一；一级页去装饰性大徽章。保留现有AppDialog的焦点返回，移动按钮可键盘使用。
- [x] 运行`pnpm --dir web test -- src/components/navigation/catalog.test.ts src/stores/workspacePreferences.test.ts`，桌面/手机核对当前页未钉住时更多状态。

**完成条件：** 正常使用不被一排pin控制打扰；旧偏好与链接兼容，显示层变化可独立撤回。

### T3：建立兼容的明细只读筛选契约

**Files：** 修改`web/src/api/transaction.ts`、`web/src/utils/transactionListParams.ts`、`backend/internal/service/transaction.go`、`backend/internal/repository/transaction.go`；如复用查询需要，新增计划文件`backend/internal/repository/transaction_filter.go`。测试现有`transactionListParams.test.ts`、`backend/internal/repository/transaction_repository_test.go`、`backend/internal/service/transaction_test.go`与`web_finance_regression_test.go`。

**接口（本任务新增建议）：**

```ts
// 扩展现有TransactionListParams，不移除现有字段
type TransactionScope = 'ledger' | 'statistics'
// scope?: TransactionScope; member_id?: string; unassigned_member?: boolean
// uncategorized?: boolean; tag_name?: string; with_summary?: boolean
// TransactionListResponse.summary?: { income: number; expense: number; net: number }
```

Go的summary金额使用`money.Amount`。`scope`缺省ledger；statistics要求`type=income|expense`并复用现有StatisticsScope；with_summary只允许statistics。现有include_system语义在ledger中保留，statistics与include_system=true冲突返回400。

仓储共享过滤构造函数的计划签名：`transactionQuery(db *gorm.DB, filter TransactionFilter) (*gorm.DB, error)`；列表、计数、summary使用同一条件、独立查询实例，分页不施加到summary。只读汇总不修改现有统计算法。

- [x] 先接已有account_id/category_id的前端组装单测；增加scope、互斥字段、非法日期与未知枚举校验。
- [x] 构造合成数据测试：普通支出100+20，借贷支出300，分期本金400，系统调整50；同范围预算/统计/下钻expense只能为120。软删除、其他用户交易均排除。
- [x] 再测试账户转出/转入筛选、100+笔多页、成员归属与代付者区分、未归属/未分类、月末时间、标签完整元素与子串不匹配。
- [x] 实现只读请求/仓储扩展。标签按现有JSON名称数组精确过滤，必须在数据库分页前执行；不允许先取20条再用JS/Go筛。SQLite为必验；其他已支持方言用现有方言分支验证，无法验证须写明，不以LIKE假装兼容。
- [x] category/member资源范围校验不泄漏跨用户详情；过期引用显示明确状态，不扩大为全部。无新schema，无历史修改。
- [x] 运行`pnpm --dir web test -- src/utils/transactionListParams.test.ts`；在backend目录运行`go test ./internal/repository ./internal/service -count=1`（先确认沿用临时测试DB、不读取开发配置）。记录新增契约审查。

**兼容风险：** 可选字段保持旧调用结果；日期沿后端现有时区，不偷偷改UTC。此任务涉及公共API，必须获该批授权后实施。非法旧标签JSON需明确按现有解析语义处理，不能查询崩溃或重写历史；方言能力缺口是阻塞该筛选的条件，不阻塞已验证账户/分类筛选。

**B1验收（2026-10-26）：** 已完成SQLite默认环境的T3契约。MySQL 8 / MariaDB 10.6+与PostgreSQL 16+的精确标签分支已实现能力保护，但未在真实数据库服务运行；旧版本仅在请求标签筛选时返回明确422，不改变其他查询。不能据此宣称跨数据库已全面验收。B1的明细页本身完成账户/分类/归属成员/标签、URL往返及完整汇总；T4其他页面下钻仍留B2。详见本批仓库外 `ux-batch-b1/VERIFICATION.md`。

### T4：把统计、预算、家庭和标签接到明细

**Files：** `web/src/views/{TransactionsView,StatisticsView,BudgetView,FamilyView,TagView}.vue`、`web/src/utils/transactionListParams.ts`及测试；扩展`web/e2e/{analysis-flows,finance-polish,statistics-scale}.e2e.ts`。

**接口：** 在现有params工具内新增计划纯函数`parseTransactionFilters(query): TransactionListFilters`、`serializeTransactionFilters(filters): Record<string,string>`；扩大现有filters类型到T3字段。若工具已有等效函数则扩展，不建第二套URL系统。

- [x] 按Spec写下钻映射与URL往返单测，含未分类、未归属、特殊字符标签；无参数链接维持原行为。
- [x] 分类排行/预算已用/家庭成员金额增加可键盘操作入口；默认跳转携带来源与范围，不使用猜测出来的实体ID。
- [x] 明细显示当前条件及口径，返回保留来源日期；筛选变化重置分页，旧请求不能覆盖新结果。summary来源是T3完整范围，不是当前页。
- [x] 运行筛选单测；在既有analysis-flows补入同一fixture下“汇总金额=明细summary”的断言，以及返回/刷新/无结果/请求失败。
- [x] 1440/390验收“找某月某类支出”全路径，手机筛选可收起、已选项不丢，保留系统凭证保护。

**完成条件：** 用户不需要记下分类再手动重新搜索。T3未通过时不能发布可能金额不一致的下钻入口。

**B2验收（2026-10-29）：** T4前端查账闭环已接入。统计分类、预算已用、家庭成员/未归属及标签使用现有T3接口，来源月份/收支类型与家庭展开项随URL恢复。清除或重置条件保留统计口径；需要切换全部流水时由用户明确选择。历史NULL/空分类仅在展示层合并，月份空值提交后恢复已选值，不修改数据库、历史金额或后端契约。相关只读E2E采用独立spec `analysis-drilldown-readonly.e2e.ts`，避免原analysis-flows中的初始化/AI写入用例污染主开发数据。557项单测、build与加载契约通过；三浏览器下钻及原筛选回归48/48；最终非法草稿/无效URL恢复分支另行复测12/12。独立复审问题全部关闭。主环境真实数据回读与限制见 `output/playwright/VERIFICATION.md`。本次只完成T4，不代表后续T5–T10或全项目发布验收完成。

### T5：轻量记账与模板预填

**Files：** `web/src/components/TransactionDialog.vue`、`web/src/utils/transactionDialogOptions.ts`、`web/src/api/template.ts`（只在类型适配必要时）、`web/src/components/ui/OptionPicker.vue`（仅必要改动）；测试`TransactionDialog.test.ts`、`transactionDialogOptions.test.ts`与`web/e2e/{ledger-flow,transaction-retry,ui-priority}.e2e.ts`。

**接口：** 在现有options工具新增计划`templateToDraft(template: QuickTemplate, transactionDate: string): TemplateDraft`；TemplateDraft仅包含type/amount/account_id/category_id/remark/transaction_date。模板仅GET读取；保存走现有交易创建幂等请求。

- [ ] 补测试证明选择模板只预填、0次apply/创建请求，覆盖有草稿确认、取消、失效账户/分类、日期不是模板旧日期。
- [ ] 主区突出金额/分类/账户/时间；低频字段展开但有值时显示摘要。完整分类搜索继续保留历史ID。
- [ ] 账户复用可搜索选择器；多账户不自动选择第一个，历史编辑不覆盖原选项；空账户/全归档状态能解释原因。
- [ ] 沿用现有重复提交锁和请求恢复；未确认结果时不新建一次。模板预填不擅自维护used_count，不改原模板apply路径。
- [ ] 运行`pnpm --dir web test -- src/components/TransactionDialog.test.ts src/utils/transactionDialogOptions.test.ts`；已有retry/ledger-flow在CI验证保存与回读。

**完成条件：** 默认表单更短，但关键落账字段始终可见；无数据迁移，不新增浏览器长期行为追踪。

### T6：账户、管理清单、预算与家庭密度

**Files：** `web/src/views/{AccountsView,AccountLogView,CategoryView,TagView,TemplateView,BudgetView,FamilyView,LendingView,ReportView}.vue`、必要的`finance-pages.css`与既有ActionMenu调用；测试`web/e2e/{management-flows,populated-layout,ui-second-batch,page-footers}.e2e.ts`。

**接口：** 复用现有API与ActionMenu，不将分类、标签、成员抽象为一个通用业务表单。来源名称用显示映射，原始source值不改。

- [ ] 账户保留材质，主要点击看流水、管理进更多；分类/流水改分组清单，表格或行不把所有信息塞进同一行。
- [ ] 空家庭/借贷减少零指标；预算无成员时折成一行入口，有现存成员预算则保留卡片。已归属/未归属金额不变。
- [ ] 预算按现有风险状态排序，不修改阈值；为排序稳定性/0金额/超额情况补纯函数断言，若原逻辑内联则在同目录提取最小工具。
- [ ] 统一“当前余额/借贷/账户流水/设置”等文案；报告标清时间范围和现有月均口径，不改统计结果。
- [ ] 1440/390/320检查长账户名、99账户的扫描/操作、0成员有支出、同名分类与列表底部。对父组件调整跑`pnpm --dir web test -- src/views/financePolish.test.ts`。

**完成条件：** 页面高度随实际内容而不是装饰卡增加；危险操作仍有原保护，空状态与网络失败区分。不得将当前Demo噪声当作自动清理授权。

### T7：负债操作上下文与AI阅读层级

**Files：** `web/src/views/{DebtManagementView,DebtView,ReminderView,AIView}.vue`、`web/src/components/ai/AIReportDocument.vue`、`web/src/assets/ai-report.css`；测试`web/src/views/{aiReportPresentation,aiReportFlow}.test.ts`与既有负债/AI相关e2e，不改Go财务/模型服务。

**接口：** 继续使用原账户/计划/付款/报告类型；UI只改变入口与展开顺序。DebtManagementView当前用v-show保持DebtView和ReminderView挂载，以保留待确认财务请求；不能为切换更轻快改成销毁组件丢失待处理操作。

- [ ] 为账户未选、历史提醒、响应失败与切换视图时存在待确认操作建立浏览器合成状态。
- [ ] 付款动作明确所属账户；把利息入账/凭证/撤销放到上下文，但不隐藏余额构成与业务阻止原因。
- [ ] AI按建议/发现/依据/完整报告分层，默认减少重复数字；全文可查、失败可恢复。无实体引用时只给通用链接，不推断交易对象。
- [ ] 不修改prompt、发送范围、缓存、超时或模型；不调用真实AI验证纯展示改动。
- [ ] 运行`pnpm --dir web test -- src/views/aiReportPresentation.test.ts src/views/aiReportFlow.test.ts`；CI补`ai-report-state.e2e.ts`及现有分期表单场景。桌面与手机查看旧提醒、新计划、空报告、失败、长报告。

**完成条件：** 显示更简单，账务含义不被简化掉；新老债务继续各自受保护。

### T8：设置结构与恢复前确认

**Files：** `web/src/views/SettingsView.vue`、必要的既有AppDialog/SelectionControl调用；测试`web/e2e/{dialog-completion,management-flows}.e2e.ts`。不改备份格式、恢复后端、权限和密钥策略。

**接口：** 选择文件只更新本地待确认File；显式确认才调用原恢复API。允许显示文件名/字节大小等可证明信息，不能声称已完成服务端预检。

- [ ] 设置标题与分组按Spec整理；个人资料为一行，不占用两块无关财务指标；复用现有入口。
- [ ] 通知开关具备语义状态和失败回退；不发真实通知或更改真实开关来做外观验证。
- [ ] 用浏览器拦截恢复API写测试：选择文件/取消均0请求；确认后1请求；提交中重复点不增请求；失败保留可重试状态及警告。
- [ ] 将选文件即恢复改为确认后恢复；不新增服务端预检，不自行生成/恢复备份。导入preview/validate/commit/rollback保持。
- [ ] 桌面/手机检查焦点、文件长名、警告、取消与失败；恢复成功端到端只沿既有CI合成备份验证，不动主Demo库。

**兼容风险：** 增加一步主动确认，API与文件格式不变。此是数据操作入口的行为变化，实施授权须明确覆盖；无授权时仅推进设置普通展示，不改恢复触发。

### T9：轻物品低维护闭环

**Files：** `web/src/views/InventoryView.vue`、`web/src/components/inventory/{domain.ts,ItemAppearance.vue,AppearancePicker.vue,iconLibrary.ts,pending.ts}`、`web/src/assets/inventory.css`；必要时新增计划`web/src/components/inventory/stockAction.ts`专管一次状态更新/撤销。复用`web/src/api/inventory.ts`；测试同目录`domain.test.ts/iconLibrary.test.ts/pending.test.ts`，新增计划`stockAction.test.ts`，扩展`web/e2e/{inventory,inventory-boundaries}.e2e.ts`。

**接口：** 沿用`inventoryApi.updateBatch(itemId,batchId,{location,status,expires_on,version})`；撤销记录仅存当前会话的`itemId/batchId/before/afterVersion`，不持久化第二份库存。快速状态操作请求包含该批原位置/日期，不能清空它们。

- [ ] 调整初次入口为添加第一件，默认词典可选；不调用initialize作为打开页面的副作用。添加时外观/规格后置。
- [ ] 为单批次、多个未用完批次、全用完、unknown、过期+未过期混合写domain单测；多批次先选具体批，补货仍走原addBatch而不是把旧过期批重置为有。
- [ ] 先写状态/撤销测试：成功新version再撤销、网络失败不假成功、响应丢失先回读、409不覆盖、撤销失败保持服务器事实。
- [ ] 实现状态菜单和会话撤销；保留批次详情入口及request恢复机制，不新增库存汇总写模型。
- [ ] 分类用上下移动替数字；用途影响药箱需可见说明；远程图标loading/error有本地占位，中文别名失败仍可英文/ID/Emoji继续。
- [ ] 运行`pnpm --dir web test -- src/components/inventory`；既有CI真实写入回归验证创建/批次/冲突/归档/备份，不在30550初始化或seed。
- [ ] 30550以浏览器合成响应查看有/少量/未知/空/长列表；主Demo现有数据只读。未来要真实写Demo，另明确所创建测试记录和可撤销范围，不能把旧数据当垃圾清掉。

**完成条件：** 用户能不配置图片/分类就用清单；更新对象明确、失败可恢复。照片、待购、菜谱和AI生图仍未实现。

### T10：完整回归与可检查交付

**Files：** 本轮受影响测试与证据；若需要可新增一个计划`web/e2e/daily-use-readonly.e2e.ts`作为同一Playwright体系内的只读场景集，不新增测试框架/启动器。CI配置和门禁保持。

**接口：** 只读场景运行前检查服务已存在，不自动启动。浏览器拦截合成业务写响应，未覆盖的非GET业务请求一律阻止并让测试失败；认证仅沿已授权登录流程，不进行auth/init。不能通过设置ISOLATED变量骗过旧测试守卫。

- [ ] 分类现有测试后只运行安全子集；旧写入套件留在现有CI runner。复用fixtures/断言，新增文件仅用于既有spec无法安全接主预览的只读部分。
- [ ] 本地完整Web单测、build及必要验证：`pnpm --dir web test`、`pnpm --dir web build`、`pnpm --dir web verify:brace-depth`、`pnpm --dir web verify:bundle`、`pnpm --dir web verify:attachments`。Go相关包及完整`go test ./...`只在确认测试DB隔离/配置不触碰主库后运行。
- [ ] 三浏览器桌面1440×1000、手机390×844主流程；320×740关键金额/弹窗、768/1024断点。覆盖浅/深、顶部/侧栏、键盘、200%文字、reduced-motion与长内容。
- [ ] 对首页、登录、外观、报告、导入/备份入口做外溢回归；首页不重做布局。真实手机/虚拟键盘未检验时明确标未验，不用viewport测试替代。
- [ ] CI完整写入流程使用既有fixture和临时测试库；仅在另有推送/触发授权后运行。核对准确HEAD、失败/重试/flaky/skip及备份恢复证据，不仅看绿色汇总。
- [ ] 独立复核改动边界、数据口径、可访问性、主题与失败恢复；修复新发现的问题后只重验受影响部分，最终记录当前准确结果。
- [ ] 交付改动清单、截图、测试命令/结果、未验证项、撤回边界；保留唯一开发环境运行。不自行提交、推送或部署。

## 5. 完整覆盖矩阵

| 用户任务 / 页面 | 验收动作 | 测试证据 |
|---|---|---|
| 首页 | 进入、滚动、打开编辑/画廊、取消，确认样式未外溢 | 既有widget用例 + 新截图；写偏好用例不直连主库 |
| 导航/设置/外观 | 顶部侧栏手机、超额钉住、唯一高亮、失效保存、主题切换 | T2单测、导航e2e；切换状态在浏览器测试上下文内 |
| 记账/模板 | 打开、预填、覆盖确认、取消、重试、保存回读 | T5单测 + CI ledger/retry |
| 明细/统计/预算/家庭/标签 | 筛选、下钻、分页汇总、返回、空/失败 | T3仓储/service + T4浏览器 |
| 账户/流水/分类 | 搜索/查看、更多、长名称、原始ID、键盘 | T6只读展示 + CI管理流程 |
| 负债/旧提醒/借贷 | 选账户、看计划、打开付款、金额构成、撤销保护 | T7只读 + 原财务写入回归 |
| AI报告/配置 | 无报告、长报告、失败、范围信息、设置返回 | 模拟服务响应；不真实调用模型/读取Key |
| 物品/药箱/到期/外观 | 首次添加、状态、选批、撤销冲突、图标不可用 | T9纯函数/组件 + CI真实API |
| 年度报告 | 年份/最近12月可辨、正负图表与小字 | 报告既有用例 + T6截图 |
| 登录/通知/API访问 | 标题、表单标签、焦点、开关语义、错误展示 | 源码/拦截响应；不改真实权限、密码、Token |
| 备份/恢复/导入 | 文件选择取消、确认前无请求、失败恢复、危险警告 | T8拦截验证 + 既有CI合成备份 |

## 6. 退出条件、回退与未决项

**每批通过：** 目标任务真实可操作，未改变历史数据/口径，受影响测试通过，桌面手机视觉检查完成；失败、超时、取消、返回没有悬空状态。只做了源码检查的项不得标成实机通过。

**整体通过：** T0–T10中已批准范围全部完成；无未处理高影响金额/查询/误提交问题；完整当前HEAD验证和人工视觉结果明确。未获授权执行的CI/写入/真机测试须列出，不能据此宣布合并标准已满足。

**回退：** 每批记录本次diff；仅反向撤回本批自己的更改，不reset、不恢复整份旧文件覆盖WIP。API扩展默认保留旧行为；不设计迁移和历史重算，因此无需数据回滚。若执行中发现必须迁移，暂停该子任务并给新影响评估。

**需要后续明确的业务决策（不阻塞A批）：**

1. 历史同名分类要不要治理：当前推荐只改善辨识，不合并。
2. 新旧负债口径要不要统一：当前推荐继续保护，不能通过UI自动转换。
3. 标签JSON的其他数据库方言及坏数据兼容：必须实测，未证实不宣称支持；不暗中清洗。
4. 真正的恢复预检、照片、待购、菜谱、小票Agent：各自独立需求/契约/成本评审；本计划仅预留产品方向。
5. 若用户同意后续生活功能，先验证轻库存是否能坚持使用，再扩待购和今天吃什么；不因技术可做就全部加入首屏。

**本次文档交付状态：** 仅方案与计划；没有执行上述步骤，没有改业务代码、数据库、依赖或服务，也没有暂存、提交或推送。

## B1完成记录（2026-10-26）

- 范围：包体预算收尾、T3只读契约及T4中的明细筛选/URL承接部分。没有接入统计/预算/家庭/标签页面下钻，未推进T5–T9。
- 体验：保留现有卡片、主题与AppDialog；筛选抽屉增加可搜索的账户/分类/成员/标签，含归档与缺失引用；取消不应用，失败保留旧结果并说明，刷新/返回/分页沿URL条件；Escape先关闭选项再关闭弹窗。
- 包体：共用30组完全相同的Tailwind class字符串，Settings仅导入版本号；未改依赖/构建配置/预算。全量raw从1,007,669降至999,669字节（含B1），原预算1,000,000；余量331字节，下批新增UI前需继续基于产物做优化，不能直接抬门禁。
- 验证：Web 495/495；Go repository/service/handler全包通过；三浏览器320/390/1440含A批回归60/60，末次B1修改后相关18/18；build/type/bundle及git diff --check通过。共享表单样式12种浏览器/尺寸/主题组合计算样式零差异。
- 主环境：仍唯一Vite 30550 + Go 30551；后端原位替换，现有Demo的23张业务表1,102行前后hash一致。实际登录主预览只做筛选和汇总查看，没有增加/修改/删除交易。
- 交付边界：保留全部既有WIP，未暂存、提交、推送。数据库方言实测范围仅SQLite；未重跑整仓远端CI，也不声明已达到合并标准。
