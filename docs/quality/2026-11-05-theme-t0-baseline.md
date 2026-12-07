# T0 主题与数据兼容基线

日期：2026-11-05，Asia/Shanghai。对象：本项目已有 WIP 上的 Web。T0 运行时前态已采集并通知主代理解冻；之后的检查全部记为后续兼容复验，不能作为迁移前性能数据。

## 交付与权限边界

本任务只新增以下四个文件：

| 文件 | 职责 |
| --- | --- |
| `web/src/platform/storage/registry.ts` | T0 存储元数据清单；不读写存储、不注册生命周期、不迁移业务记录 |
| `web/src/test/fixtures/compatibility.ts` | 由现有解码器、类型和 fixture 支持格式构造的脱敏样本与内存存储工厂 |
| `web/e2e/theme-baseline-readonly.e2e.ts` | 使用原应用的安全 fixture characterization、请求计数、兼容解码和公开入口检查 |
| 本文 | 固定前态、来源、复现命令、清单和验证边界 |

没有修改公共 `financeApp.ts`、主题 Store、外观存储、业务实现、依赖或服务配置。没有 Git 操作、安装、启动/停止服务、读取用户浏览器配置、修改真实 Demo 数据或真实主题/导航偏好。复用原 `30550` Vite 和 `30551` Go 进程；测试页面来自 `30550`，业务 API 全部由 fixture 回答。没有测真实后端处理时延。

遵循项目的代理规则以及 RTK 和本批审计、迁移计划。Playwright 用于真实浏览器；交付验证按 `verification-before-completion` 核对实际命令结果。

## 固定的迁移前证据

证据根目录：

```text
/Users/sky/.codex/visualizations/2026/11/05/theme-t0-t3/
```

以下目录保存成功的原始前态，后续没有重跑覆盖：

```text
t0-prestate-confirmed/
  .last-run.json                       status=passed
  summary.json                         运行时文件 SHA-256 与测量汇总
  theme-baseline-readonly.e2-123a9-ntime-before-migration-1440-chromium/
    cold-baseline.json
    runtime-baseline.json
    filter-dark.png
    filter-light.png
  theme-baseline-readonly.e2-123a9-ntime-before-migration-1440-chromium-repeat1/
  theme-baseline-readonly.e2-123a9-ntime-before-migration-1440-chromium-repeat2/
  theme-baseline-readonly.e2-8b0fd-untime-before-migration-390-chromium/
  theme-baseline-readonly.e2-8b0fd-untime-before-migration-390-chromium-repeat1/
  theme-baseline-readonly.e2-8b0fd-untime-before-migration-390-chromium-repeat2/
  theme-baseline-readonly.e2-0ffdf--loads-ten-actual-API-pages-chromium/
    long-list-baseline.json
    long-list-dark.png
```

长列表另有 `-repeat1`、`-repeat2` 两轮。原前态汇总在 `2026-11-05T10:03:59.774Z`，即北京时间 `18:03:59.774` 写出，记录以下运行时文件的 SHA-256：`stores/theme.ts`、`index.html`、两份主题 CSS、`WorkspaceLayout.vue`、QueryClient、公共 finance fixture、锁文件。它是采集时源码身份的证据，不能用后续工作区内容替代。

根目录的 `t0-baseline-analysis.json` 是从原 JSON 追加生成的解释性索引；没有改变原前态目录。原始 `summary.json` 的 `mounts` 字段表示 hook 事件增量，判断事件种类以原 `events` 为准。

早期 `t0-prestate-first` 存在把导航按钮写成链接选择器的超时；`t0-prestate` 存在把顶栏图标新增挂载也判成业务重建的断言失败。两次尝试保留，仅 `t0-prestate-confirmed` 是成功的迁移前基线。

## 请求数与可重复性能数据

迁移前命令如下。当时文件含 4 个测试，重复 3 次，**12/12 通过，25.3 秒**。本文件后续增加了兼容检查并把用例名称改为 characterization；现在重跑只能称为后续复验。

```bash
LEDGER_WEB_E2E_BASE_URL=http://127.0.0.1:30550 \
pnpm --dir web exec playwright test e2e/theme-baseline-readonly.e2e.ts \
  --project=chromium --workers=1 --repeat-each=3 \
  --output=/Users/sky/.codex/visualizations/2026/11/05/theme-t0-t3/t0-prestate-confirmed \
  --reporter=line
```

**不要再次使用上面已固定的输出目录。** 后续命令使用下文独立目录。

条件：新建非持久浏览器上下文、1440/390 × 900、`zh-CN`、`Asia/Shanghai`、系统浅色、`reducedMotion=reduce`、Vite 开发资源、原 finance fixture 的脱敏账户 928。使用真实时钟，没有安装 fixture 的假时钟。服务端和浏览器冷暖、宿主负载未固定，也没有 CPU/网络节流。

`wallMs` 包括 Playwright 动作、自动等待、状态采样和两次 `requestAnimationFrame`；`pageMs` 是同一页面内前后 `performance.now()` 的差。冷加载另外保留 Navigation Timing、Paint Timing、Resource Timing 和支持时的 Long Task 记录。这些数据是本机开发测试的观察值，不能当作用户 INP、纯渲染耗时、生产包性能或收益承诺。

### 1440 代表路径

表内耗时依次是三轮 `wallMs`，单位毫秒。请求计数包含 `/api/v1/auth/refresh` 的 fixture POST。

| 路径或动作 | 业务请求数，每轮 | 非业务请求数，每轮 | 新增挂载事件，每轮 | 三轮耗时 ms |
| --- | --- | --- | --- | --- |
| 冷加载 `/#/transactions` 至一条明细可见且查询空闲 | 9 | 669 | 84 | 942.26 / 816.05 / 816.42 |
| 首次进入预算 | 3 | 15 | 19 | 145.14 / 146.14 / 146.33 |
| 返回明细 | 0 | 0 | 18 | 63.73 / 65.17 / 64.44 |
| 再次进入预算 | 0 | 0 | 19 | 82.55 / 80.41 / 82.60 |
| 再次返回明细 | 0 | 0 | 18 | 63.79 / 64.25 / 64.61 |
| 打开筛选明细弹层 | 0 | 0 | 171 | 107.36 / 109.45 / 108.62 |
| 弹层输入后系统切深色 | 0 | 0 | 2 | 151.35 / 165.83 / 166.07 |
| 保持弹层切回浅色 | 0 | 0 | 2 | 144.92 / 69.94 / 142.91 |
| 常用导航草稿下移明细，随后取消 | 0 | 0 | 0 | 51.02 / 54.42 / 55.74 |

669 是 Vite 及当前模块图产生的非业务请求计数，不能与生产 chunk 数等同。171 包含 Nuxt UI/Reka UI 的内部组件，不代表 171 个业务模块。

冷加载的 9 次业务请求是：

```text
GET  /auth/status
POST /auth/refresh
GET  /auth/profile
GET  /transactions?page=1&page_size=20
GET  /categories
GET  /accounts?include_archived=true
GET  /family/members
GET  /tags
GET  /auth/profile
```

第一次预算的 3 次请求是 `/budgets?month=2026-11`、`/categories?type=expense`、`/family/members`。两次预算往返在 QueryClient 的 10 秒 `staleTime` 内完成；没有测超过 staleTime 后的导航，不能推广为永久零请求。

### 390 与长列表

| 项目 | 三轮观测 |
| --- | --- |
| 390 冷加载 | 9 次业务请求、669 次非业务请求、54 个新增挂载；1271.07 / 856.20 / 834.44 ms |
| 390 弹层切深色 | 0 次业务请求；117.70 / 159.13 / 75.58 ms |
| 390 弹层切回浅色 | 0 次业务请求；123.57 / 157.09 / 156.89 ms |
| 390 导航草稿重排 | 0 次业务请求；123.35 / 61.21 / 61.96 ms |
| 1440 长列表 | 200 条，按 UI 的 20 条分页点击加载，共 10 次明细 GET；包含初始化的业务请求总数为 18 |
| 冷加载至 200 条并完成主题检查 | 1978.86 / 2028.96 / 1994.68 ms |
| 第 2—10 页单次加载 | 27 次观测范围 79.48—152.69 ms；每次仅 1 个分页请求 |
| 200 条列表系统切深色 | 业务请求增量 0；128.88 / 146.50 / 130.58 ms |

每页 fixture 都使用实际的 `page`、`page_size` 参数切片，页面确实累计到 200 个 `.transaction-row`；没有把 200 条塞进 `page_size=20` 的单页响应。

## 状态稳定性的证据及测量边界

迁移前筛选弹层分别在 390/1440 测了两次系统模式变化，确认：

- 开始日期持续为 `2026-10-01`，焦点仍在同一个输入节点。
- `.finance-frame`、dialog、活动字段的 DOM 对象引用保持。
- URL hash、全部 localStorage 原字节保持；未应用的导航重排及取消也不落盘。
- Query Key、queryHash、状态、`dataUpdatedAt` 完全相同，缓存中的 Query 对象引用也相同；切换没有追加业务请求。
- 冷加载时可观察到 userId 为 `null` 和 `928` 的不同 Query 身份；首次预算后总缓存条目为 7。主题没有把不同身份合并。

实际 Query 身份仍为：

```text
['ledger',
 { origin: 'http://127.0.0.1:30550', apiBase: '/api/v1',
   userId: 928, sessionGeneration: 0 },
 domain, resource, parameters]
```

原轻量 Vue hook 记录了 `component:added`，**没有实现 Vue 发出 `component:removed` 所需的 `cleanupBuffer()`，因此原前态卸载次数未测量**。不能把原日志中的零 removal 当成没有卸载。业务不重建的结论还依赖输入、页面、弹层 DOM 和 Query 对象的独立稳定证据。每次主题变化确实有 `Icon` 和一个匿名组件的 2 个新增挂载事件，不能声称全树零挂载。重复路由导航会新增业务页实例，本任务没有要求缓存整个页面。

后续测试补上 `cleanupBuffer() { return false }`，按业务组件筛选新增/卸载事件，并增加真实交易编辑表单的公开 `theme.setPreference()` 动作测试：备注、输入节点、焦点、路由、Query Key/对象保持，业务请求增量为 0。该测试只在独立上下文保存外观偏好；不操作用户真实偏好。后续结果不能补写成原前态实测。

## 安全 fixture 合约

沿用 `financeFixture`，在本文件内别名为 `installFinanceFixture`；公共 fixture 未改动。T0 关闭公共 fixture 的假时钟，并在后续完善中把 fixture 和防护都注册到 BrowserContext，覆盖该上下文的新页面。使用非持久上下文，不载入用户 Cookie、storageState 或浏览器 profile，`serviceWorkers=block`。

防护的行为：

1. `LEDGER_WEB_E2E_BASE_URL` 必须严格等于 `http://127.0.0.1:30550`；拒绝 `LEDGER_WEB_E2E_DIST_DIR`，不把旧 dist 当当前运行时。
2. 业务 API 使用有限路径白名单，只允许已定义 GET 和 fixture 的 `POST /auth/refresh`；公共 fixture 在下一层合成响应。
3. 未知读取、所有未声明写入、非 API 的 fetch/XHR、其他 origin、直接访问 30551、不同 API 版本均 `route.abort('blockedbyclient')`；不调用 `route.fetch()`，不回退到真实业务 API。
4. 同 origin 的页面、脚本、CSS、图片、字体等 GET 资源继续读取现有 Vite。HMR 是开发资源连接，没有拦截或关闭用户现有服务。
5. 每个正常流程末尾要求 `blocked=[]`、`pageerror=[]`。负向测试专门验证被拒请求。

原前态已验证 4 类拒绝。后续三端分别验证 10 类：未知 GET、交易 POST/PATCH/PUT/DELETE、错误 method 的 refresh、v2 API、API 根路径、非白名单业务 fetch、直接访问 30551。全部在路由层终止。fixture 样本插入、交易自动草稿和主题保存只发生在测试上下文或注入的内存 Map 中。

## 存储与兼容清单

完整元数据见 `web/src/platform/storage/registry.ts`。清单保存 namespace、介质、owner、作用域、实际版本、解码器、并发规则、恢复/清理条件和已有测试入口；没有把这些描述实现成通用迁移或财务队列。

| 项目 | 介质 | 兼容关键点 |
| --- | --- | --- |
| 旧 `theme` | localStorage | 无版本原始字符串；缺失、损坏、看似 future JSON 都按 system；读取不修复 |
| workspace navigation/home | localStorage | 原 API/user namespace、v1、revision、严格 envelope、两端独立顺序与卡片 config/sizes |
| 交易 draft、write、legacy marker | IndexedDB `personal-ledger-transaction-drafts` v1 / `records` | 原 key、editVersion、附件 ArrayBuffer/旧 Blob、草稿 revision、原请求及一次性导入标记 |
| 旧交易 write | sessionStorage | 原 userId/key/payload/attempt；仅已有领域迁移在持久提交后清理来源 |
| 账户创建 | sessionStorage | 使用 `owner` 字段；不能套用其他 journal 的 `userId` 格式 |
| template/lending 创建 | sessionStorage | 原 kind、模板信息、payload 属性顺序、日期与幂等 key |
| debt 命令 | sessionStorage | plan/payment/allocation/interest/reversal 各自原 target/payload；不新增统一重试 |
| reminder/lending 还款 | sessionStorage | 原 kind/target key；旧记录允许无 owner 读取，但必须阻止重发 |
| inventory pending | sessionStorage | owner 实际为 `userId:created_at`；保留 requestId、nested item draft |
| 净值 pending/reconciled | localStorage | owner 为 JSON `[origin,apiBase,userId]`；原 nonce/attempt、来源/目标 revision、历史结果 unknown |
| restore operation | localStorage | 当前无 version 的 id/filename 也受支持；显式 v1；原 operation；四状态不合并 |
| restoration notice | localStorage | namespace v1，body 没有 version；只传确认后的公开结果，不是服务器事实副本 |
| storage guard / restore guard | 独立 IndexedDB | 空对象仓库只用于事务互斥，不保存业务 payload；不删除旧 DB |
| setup token | sessionStorage + 原内存回退 | 仅登记 key/生命周期；不提供凭据样本，不并入普通偏好或 Query |

新 `personal-ledger:appearance:v1` 的缺失/有效/损坏/未知版本/未知 ID 样本独立导出，明确服务 T2 合同；不把 T2 的后续接入写成 T0 已有持久化格式。旧 `theme` 的“未知版本 JSON”属于未知原始字符串；只有新 envelope 才有 `unsupported` 版本语义。

样本全部来自仓库支持格式，名称、ID、金额与附件内容为人工脱敏值，没有从真实 Demo 导出账户或附件。附件是失败上传草稿中的不透明字节样本，用于验证字节保全；没有执行上传、文件预览或声称该内容是可上传的有效 PDF。

后续三端各执行 54 条直接断言：

| 样本组 | 断言数/端 | 已直接验证 |
| --- | --- | --- |
| 新外观 / 旧 theme | 5 / 7 | 读取状态、未知 ID 保留、旧值回退、不修复原字节 |
| workspace 两分区 | 10 | 缺失/损坏/空 revision/未来版本/有效；原 envelope、两端顺序 |
| 新字节 / 旧 Blob 草稿 | 10 | 原表单、editVersion、附件字节；版本/owner/API/target 异常拒绝且不覆盖 |
| IndexedDB pending | 1 | 原 key/payload/attempt/draftRevision |
| 六类可注入 journal | 12 | 原 payload 与 key/nonce/attempt；未知版本保留 |
| 两类 repayment | 2 | 有 owner 可核对；无 owner 可读但不授权发送 |
| restore 记录与四状态 | 3 + 4 | 无版本/显式 v1/notCommitted，以及四个公开结果状态 |

账户私有 reader、legacy marker、restoration notice、互斥和 setup token 另登记已有测试；没有为了测试导出私有函数。fixture 中账户和内容色样本没有当成新的全局业务字典。

## 路由、组件与允许保留的内容色

源码路由清单如下。除表中实测项，其余是职责与后续验收入口登记，不表示本次逐路由 UI 全覆盖。

| 路由 | 所有者 | 后续必须保持的边界 |
| --- | --- | --- |
| `/login`、`/setup` | identity | 登录/初始化状态与凭据生命周期 |
| `/` | app/workspace | 卡片 ID、两端顺序、未保存重排、容量与取消 |
| `/appearance` | app/workspace | 外观草稿、应用/取消、首帧、冲突；由 T2 实施者负责 |
| `/transactions` | transactions | 本次实测：明细、分页、筛选、编辑、Query/焦点；保留草稿及附件 |
| `/templates` | transactions | 历史分类引用、模板原请求 |
| `/accounts`、`/account-logs`、`/account-logs/:id` | accounts | 余额口径、创建确认、历史日志和 drilldown |
| `/categories`、`/tags` | classification | 用户名称/图标/颜色、停用历史引用 |
| `/budgets` | budgets | 本次实测导航；后续保持月份/版本/未知额度与预算冲突 |
| `/debt` | router | 原 query/hash 透传重定向 `/reminders` |
| `/reminders`、`/lendings` | liabilities | 付款/消费、本息分配、待确认 owner、原 key 与版本 |
| `/statistics`、`/report` | statistics | 图表键盘、月份与消费统计、阅读位置和返回上下文 |
| `/family` | family | 成员身份、历史成员与消费口径 |
| `/inventory` | inventory | 原 requestId/version、批次、分类嵌套草稿 |
| `/ai`、`/ai/settings` | ai | 密钥输入隔离、生成副作用、历史报告 |
| `/settings` | settings + data-tools/identity | 资料/通知/Token/导入/备份/恢复各自状态与原 operation |

公共消费入口包括 `DesignSystemProvider`、`AppDialog`、`OptionPicker`、`SelectionControl`、`ActionMenu`、`Toast`、`FinancePage`、`FinanceListFooter`、`ColorPicker`、`DisplayOrderList` 及 `uiClasses`。本次没有批量迁移它们。控件的 hover/disabled/loading/error、嵌套 Escape、body Teleport、短屏/320px 和减少动态的完整视觉矩阵属于 T3/后续切片，不以本次几个截图代替。

允许作为内容保留而不随主题写回的值：

- 账户/分类/标签/成员的历史 `color`，包括 `#34c759` 绿色；是否在新主题上做显示适配由所属模块决定。
- 历史 icon 名称、emoji/图像标识、已有品牌资源；显示投影不能改财务实体原值。
- 用户附件和头像的原字节与 URL；不把它们重着色后保存成原数据。
- 图表中的业务系列身份可以稳定保留，系统文字、网格、背景、焦点和提示仍须消费主题角色。

不变的财务语义包括：十进制金额及收支/本金/利息口径、原 owner/API/会话身份、原幂等 key/payload/attempt、`edit_version`/来源 revision、预算月份依据、库存 requestId/version、附件关联与字节、恢复四状态和未知结果。主题切换没有授权生成、重放、清理或确认任何财务命令。

## Nuxt UI 当前锁定版本的公开入口

`web/package.json`、`pnpm-lock.yaml` 与实际安装包均为 **`@nuxt/ui 4.12.0`**，锁文件中的 `reka-ui` 为 `2.11.0`。这里核验的是项目锁定版本，不宣称为官方最新版本。

依据是安装包的 `dist/runtime/components/{Modal,SelectMenu,Form,Button}.vue.d.ts` 及同名 `.vue`：公开类型与实际消费两者均核对。后续自动检查对每个组件同时匹配类型入口和实现消费，输出 `nuxt-ui-public-contracts.json`。官网检索未获得可用返回，未用其他版本在线文档替代锁定包证据。

| 组件 | 公开定制入口 | 状态/行为入口与限制 |
| --- | --- | --- |
| Modal | `class`、`ui`；`content/header/title/description/actions/close/body/footer` slots；`content` 透传公开 DialogContent props/emits；全局 `appConfig.ui.modal` | `v-model:open`、`dismissible`、`modal`、`portal`、`transition`、`overlay`、`scrollable`；可用公开 autoFocus/Escape/InteractOutside 回调保留焦点，不替换私有 DOM |
| SelectMenu | `ui`、`class`、color/variant/size；`searchInput`、`content`、`portal`；default/item/item-label/item-description/empty/content-top/content-bottom slots；全局 `appConfig.ui.selectMenu` | modelValue/open/search-term、valueKey/labelKey/descriptionKey、disabled/loading、by/loop、virtualize；虚拟化会打平分组，不能默认保持组结构 |
| Form | `class`、`ui.base`；default slot 的 errors/loading；`schema/state/validate/validateOn`；全局 `appConfig.ui.form` | submit/error、公开 validate/setErrors/getErrors/clear/submit、nested/disabled/loadingAuto；默认 loadingAuto 在提交时禁用字段，可造成焦点离开，不能把提交期行为等同于仅切主题 |
| Button | `class`、`ui`；color/variant/size/activeColor/activeVariant；leading/default/trailing slots；全局 `appConfig.ui.button` | disabled/loading/loadingAuto、公开 icon props；实现把 loading 合并进 disabled，不靠 CSS 伪造操作状态 |

当前 `AppDialog` 已通过这些 Modal/Button 公开接口定制；`OptionPicker` 已使用 SelectMenu 的公开 `ui`、插槽和内容配置。T0 没有发现必须换库的证据，也没有据此证明所有 T3 状态视觉已经达标。

## 后续复验命令与结果

以下目录都是**解冻后的后续结果**，不用于前态性能对比：

- `t0-followup-chromium`：早期 3 项定向复验，3/3 通过。
- `t0-followup-final`：公开包合同、54 条兼容断言、交易表单公开主题动作、10 类请求拒绝；三端共 **12/12 通过，16.6 秒**。
- `t0-followup-summary.json`：后续结果索引。
- `t0-static-typecheck.log`：并发实现过程中的类型失败，含已修正的本任务 `originalCategory` 多余字段及当时的 T1/T2 未完成项。
- `t0-static-typecheck-final.log`：最终 `vue-tsc` 退出 0。
- `t0-registry-lint.log`：存储 registry 定向 ESLint 退出 0；项目配置本来排除 `src/test`，不将此称作完整 lint。
- `t0-compatibility-units.log`：7 个已有单元测试文件，59/59 通过。
- `t0-other-storage-units.log`：账户创建、通用创建、负债、恢复、恢复通知和 setup token 的 6 个已有测试文件，135/135 通过。两组单元共 13 个文件、194 项通过。
- `t0-delivery-manifest.json`：四个交付文件的 SHA-256；registry 静态检查为 20 项、0 个 import、0 个调用，保持纯元数据。

可复验的定向浏览器命令：

```bash
LEDGER_WEB_E2E_BASE_URL=http://127.0.0.1:30550 \
pnpm --dir web exec playwright test e2e/theme-baseline-readonly.e2e.ts \
  --grep 'supported compatibility|public theme actions|unknown requests|locked Nuxt' \
  --workers=1 \
  --output=/Users/sky/.codex/visualizations/2026/11/05/theme-t0-t3/t0-followup-next \
  --reporter=line
```

需要对当前代码重新观察全部代表路径时，移除 `--grep`，保留独立 `t0-followup-*` 输出目录；需要重复性能样本时另加 `--project=chromium --repeat-each=3`。保持 30550 已运行，不设置 dist，不启动其他服务。

本次已执行的静态与主要兼容单元命令：

```bash
pnpm --dir web exec vue-tsc --noEmit -p tsconfig.test.json
pnpm --dir web exec eslint src/platform/storage/registry.ts --max-warnings 0
pnpm --dir web test \
  src/app/workspace/home/preferences.test.ts \
  src/modules/transactions/drafts.test.ts \
  src/modules/transactions/transactionWriteJournal.test.ts \
  src/modules/liabilities/repaymentOwner.test.ts \
  src/modules/net-worth/decisionJournal.test.ts \
  src/modules/net-worth/confirmationRecovery.test.ts \
  src/modules/inventory/pending.test.ts
pnpm --dir web test \
  src/modules/accounts/accountCreation.test.ts \
  src/views/creationWrites.test.ts \
  src/utils/debtWriteJournal.test.ts \
  src/modules/settings/restoreSession.test.ts \
  src/platform/session/restoration.test.ts \
  src/utils/setupAccess.test.ts
```

本任务没有执行完整 build、全站视觉矩阵、全量业务回归或真实财务写入。原始卸载数、真实后端时延、生产包性能、跨设备真实偏好、T3 全状态对比度和动画收益均未测量。
