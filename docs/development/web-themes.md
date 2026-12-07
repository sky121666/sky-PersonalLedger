# Web 统一设计规范：主题、组件与页面模式

更新：2026-11-12。本文统一规定后续 Web 界面改动的依据、参考模式和验收条件；实际完成状态只记录在 [Web 统一验收总表](../quality/web-acceptance.md)。本次只完善文档并采集真实页面参考图，没有修改代码、数据或主题配置。

现有主题与控件机制起于 T0—T3，后续各模块实施范围以总表为准；发布规范不表示所有消费者已经符合规范。保留 Vue 3、Tailwind 4、Nuxt UI、自有主题角色和本地 Lucide，不引入第二套组件库或颜色模式管理。已有格式、历史图标/颜色、草稿与财务口径的兼容要求继续有效。

## 公开依据与适用边界

| 依据 | 本项目采用的部分 | 不据此推断 |
| --- | --- | --- |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) / [检查索引](https://www.w3.org/WAI/WCAG22/quickref/) | 以 A、AA 适用成功准则为可访问性目标；下方列出本项目高频检查项 | 通过几个自动化规则不等于全站符合 AA；下方清单不是全部成功准则 |
| [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) | 弹窗、组合框、分段/标签页、菜单等组件的语义与键盘模式；先用合适的原生控件 | APG 是实现指导；加 ARIA 不会自动修复行为，不给普通列表强加复杂 grid 操作 |
| [Apple HIG 材质指南](https://developer.apple.com/design/human-interface-guidelines/materials) | 功能层与内容层分离、克制材质、可读性优先；适配 Web 而非复制原生 API | 不将全屏毛玻璃、弹簧动画或某一种配色当作高级感的必要条件 |
| [Nielsen 十大可用性原则](https://www.nngroup.com/articles/ten-usability-heuristics/) | 状态可见、用户语言、一致性、防错、控制与恢复、简洁 | 启发式审查不能代替目标用户完成实际任务 |
| GOV.UK [辅助说明](https://design-system.service.gov.uk/components/details/) / [错误消息](https://design-system.service.gov.uk/components/error-message/) | 次要帮助按需展开；错误具体说明发生什么及如何修正 | 不隐藏多数用户完成任务必需的信息，不照搬其品牌样式 |

以上资料于2026-11-12核对。以下 UI01—UI08 是结合项目形成的规则，包含项目取舍，不冒充外部标准原文。实际任务、数据兼容与可访问性要求优先于装饰；项目已批准的主题/组件规则优先于外部视觉灵感。发现冲突时在总表说明，不静默换栈、重算金额或降级标准。审美偏好不能单独证明可用性问题，既有实现也不能单独证明符合标准。

## 统一设计规则

| ID | 约束 | 可检查的结果 |
| --- | --- | --- |
| UI01 数字可信 | 金额说明所属时间、范围及必要状态；同列单位、精度与正负表达一致，使用既有金额展示能力 | 试算/已记录、未知/零、历史/当前、已加载小计/筛选合计可区分；金额与原 API 一致；不通过换标签暗改计算口径。图表轴、图例和比较样本不误导 |
| UI02 任务与文案 | 每个页面有明确任务；同一任务区域有清楚的主动作；优先金额、内容和操作 | 移除重复介绍和内部术语；辅助说明可展开；试算、待确认、错误及不可逆后果就近可见，不仅靠悬停。标题、按钮与结果使用同一词汇 |
| UI03 视觉与主题 | 复用下方主题角色、公共排版与几何；同类页面沿用参考结构 | 不临时另造系统色、圆角、阴影和字号层级；金额使用等宽数字，长中文和金额可读；同一角色在明暗主题含义不变。截图中的 classic 兼容色和历史 Emoji 不是新增样式的来源 |
| UI04 组件与边界 | 公共控件管交互，模块管业务，应用层管导航与装配 | 优先现有组件及有限变体；确有未覆盖需求才新增。不能因一段类名或文件长度创建空抽象，也不将不同业务命令合成万能组件 |
| UI05 状态与恢复 | 首次加载、刷新、空、失败、禁用、提交、待确认分别表达 | 不用0伪装加载失败；一个模块失败不抹掉其他结果；错误保留输入；重试原操作，不把未知结果当失败重新发起。按下方状态表检查 |
| UI06 可访问性 | 使用原生语义或正确 APG 模式；键盘、焦点、缩放、对比度均可验证 | 按下方数值与操作要求检查实际消费者；不能以组件库名称或静态 token 检查替代页面验证 |
| UI07 材质与动效 | 清晰内容表面，受控的导航/浮层材质；动效解释状态和位置变化 | 不可点击卡片不做诱导点击的抬升；减少动态时保留信息与操作；动画可中断，不决定保存成功、草稿清理或财务提交。半透明叠加后的文字仍可读 |
| UI08 任务验收与成本 | 一次改动对应具体用户问题，复用已有数据和组件所有者 | 原入口、筛选/返回、草稿、金额和配置兼容；无无法解释的请求增加或页面重建。先测量再决定虚拟化或新增依赖，不以换库或测试数量证明改善 |

### 可访问性与布局底线

- 普通文字对比度至少4.5:1；符合WCAG大文本定义的文字至少3:1。识别控件或状态所必需的非文本视觉信息通常要求与相邻颜色至少3:1；按准则处理禁用等例外，不把所有装饰线都当作必测控件边界（1.4.3、1.4.11）。
- 信息不能仅靠颜色表达（1.4.1）；键盘可完成适用任务，无焦点陷阱，焦点可见且不被作者创建的内容完全遮挡（2.1.1、2.1.2、2.4.7、2.4.11）。模态框内部焦点约束与可正常退出不是焦点陷阱。
- 文字放大200%不丢内容/功能（1.4.4）；普通纵向内容在320 CSS px可重排（1.4.10）。确需二维表达的表格/图表按例外检查局部滚动，不能把整页横溢出或缩小文字作为兜底。固定页头/底栏不得挡住操作与滚动终点。
- AA目标尺寸基线为24×24 CSS px，需按2.5.8核对间距、内联等例外；项目手机主操作和常用图标按钮优先44×44点击区。44×44是本项目舒适性目标，不冒称AA统一要求；图形本身可以小于点击区。
- 表单label、错误和说明有程序关联；错误说明具体字段与修正办法，不能只弹Toast。界面状态需以适用的可访问语义表达，避免反复播报整页（3.3.1、3.3.2、4.1.2、4.1.3）。
- `prefers-reduced-motion` 是本项目附加要求；不把所有动效要求都称为AA。保留必要状态变化，移除非必要位移、计数滚动与大面积过渡。相关 [WCAG检查索引](https://www.w3.org/WAI/WCAG22/quickref/) 提供逐条定义和例外。

### 组件状态表

| 状态 | 必须表达 | 必须保留 |
| --- | --- | --- |
| 首次加载 / 刷新 | 未取得结果与正在更新已有结果有区别；缓存数据的身份/范围不消失 | 页面位置、已有可用结果；避免用零值闪替 |
| 真空态 / 无匹配 / 未知 | 没有记录、筛选无结果、额度未知分别说明；只提供相关下一步 | 当前筛选和时间范围；未知额度不算剩余/进度 |
| 局部错误 / 重试 | 哪一部分失败、是否显示旧结果、可采取的动作 | 其他模块结果、输入和焦点；禁止自动重放财务写入 |
| 可用 / 禁用 / 提交中 | 使用真实disabled/loading及可理解原因；防重复提交 | 草稿和原请求；不以动画或Toast出现判定成功 |
| 成功 / 冲突 / 待确认 | 成功有对应回读；冲突不覆盖原确认；待确认不冒称成功或拒绝 | 原key、payload和版本；继续核对原意图 |
| 取消 / 关闭 / 重新进入 | 无修改可关闭；有修改按原草稿规则处理；嵌套Escape先关闭内层 | 回到有效触发器或稳定替代位置，不清理未知结果 |

## 真实页面参考

参考图采自2026-11-12的 `http://127.0.0.1:30550`、真实Demo、现有 `classic/light`，视口为1440×1000和320×1000。它们用于约束页面结构和任务模式，不是像素冻结、全主题合格样板或L3签收。图中金额仅是当时数据，不是测试固定业务常量。入口和源码比截图更适合追踪后续演进。

| 编号 / 模式 | 真实入口与源码 | 继承的约定 | 参考图 |
| --- | --- | --- | --- |
| R01 记账 / 编辑 | 首页“记一笔”→“新增交易”；[TransactionDialog.vue](../../web/src/modules/transactions/TransactionDialog.vue) | 金额优先，交易类型明确，字段按业务组织，明确保存动作；桌面弹窗/手机底部面板沿用同一编辑状态；关闭回原触发器 | [桌面](../design/web-reference-pages/entry-1440.png) / [320px](../design/web-reference-pages/entry-320.png) |
| R02 明细 / 查询列表 | `/#/transactions`；[TransactionsPage.vue](../../web/src/modules/transactions/TransactionsPage.vue) | 标题与搜索/筛选→日期分组→金额/摘要→次要账户时间；筛选不抢占全部正文；结果区可承接焦点；已加载小计不冒充筛选合计 | [桌面](../design/web-reference-pages/transactions-1440.png) / [320px](../design/web-reference-pages/transactions-320.png) |
| R03 预算 / 核对 | `/#/budgets`；[BudgetPage.vue](../../web/src/modules/budgets/pages/BudgetPage.vue) | 月份→额度身份→金额/已用/剩余→分类/成员分区；说明按需展开，必要试算身份直接展示；已用能下钻同口径明细并返回同月 | [桌面](../design/web-reference-pages/budgets-1440.png) / [320px](../design/web-reference-pages/budgets-320.png) |

只继承表中明确的约定。R01成员/付款成员等字段默认展示是否适合高频个人记账，R02次要信息密度和筛选计数是否容易理解，R03多预算/长名称/未知额度组合下的理解成本，仍需任务验收；本轮未据此调整字段或功能。新主题不复制参考图中的classic绿色；历史内容颜色及Emoji继续通过展示适配读取。

首页属于概览模式，账户流水与年报分别补充“历史余额”和“时间/样本范围”的表达，沿用总表N01—N03。不能把所有页面都强制改成同一种卡片或表单。参考页发生结构变化时，同批更新对应图、继承约定和验收证据；未验证差距留在总表，不用旧图掩盖新状态。

## 每批改动的最小流程

1. 在现有任务/验收总表说明：解决哪个用户问题、复用哪个R模式及组件、用哪些UI规则验收。小改动几句话即可，不再创建平行计划体系。
2. 先检查适用状态和现有实现；只有明确缺口才新增变体、组件或依赖。例外记录“需求、现有方案为何不够、影响、验证、复查条件”，随对应验收项维护；不要求所有局部调整再次审批。
3. 获得实现授权后完成最小完整任务切片，再按总表验证。数字误导、数据/草稿丢失、核心操作不可达、关键可访问性失败属于阻断；审美差异单列，不能用平均分冲抵阻断。不得借例外改变公共API、财务口径或其他授权边界。
4. 对比改前/改后真实页面及任务结果，标明代码检查、自动化、fixture、真实读取/写入和用户验收分别证明什么。仅文档变更检查链接、约束一致性与写入范围，不为凑数字重跑全部业务测试。

Skill是执行辅助，本文和用户已批准方向是约束：`product-design:audit`按UI规则给事实与影响，`impeccable`在现有设计系统内实施，`review-animations`仅在动效改动时检查；不让各Skill重新决定风格或扩展授权。规范、参考模式、验收状态分别在本文、上表和统一验收总表维护，不修改全局Skill/AGENTS规则来代替项目落实。

## 所有者

| 能力 | 入口 | 约束 |
| --- | --- | --- |
| 主题 ID、模式与角色清单 | `web/src/design-system/themes/contract.ts` | light/dark 是实际模式；system 是设备偏好 |
| 名称与材质元数据 | `web/src/design-system/themes/registry.ts` | 不重复保存 CSS 色值 |
| 全部色值与几何、动效 | `web/src/design-system/themes/presets.css` | 色值事实源；每个主题提供完整明暗角色 |
| 纯主题解析 | `web/src/design-system/themes/resolve.ts` | 不读 Router、会话或业务数据 |
| 外观持久化 | `web/src/platform/storage/appearancePreferences.ts` | 兼容解码、revision 比较、合作标签页写锁与单次写入 |
| 根主题与设备监听 | `web/src/stores/theme.ts` | 应用装配层的唯一控制入口 |
| 外观编辑 | `web/src/app/workspace/AppearancePage.vue` | 内存预览、取消、应用和冲突反馈 |
| 存储清单 | `web/src/platform/storage/registry.ts` | 只有元数据；不成为业务数据的第二份权威 |

根元素使用 `data-ledger-theme`、`data-ledger-scheme`，并保留 `.dark` 与 `color-scheme`。局部缩略图和预览使用同样的属性，从同一份 CSS 继承其角色。不要在这些元素中放另一份复制的主题色表。

已有偏好默认解析到 classic；新主题为 pearl-lilac、mist-blue、smoky-rose。新增主题的系统角色不使用绿色；历史账户、分类、标签、成员、品牌与附件内容不由主题写回或清理。

## 使用主题角色

新 UI 使用有意义的角色，不按蓝、绿、红等具体色名选择业务含义：

- 内容：`--ledger-canvas`、`--ledger-surface`、`--ledger-surface-subtle`、`--ledger-surface-raised`。
- 文字：`--ledger-text`、`--ledger-text-secondary`、`--ledger-text-placeholder`；disabled 只用于禁用状态。
- 动作：`--ledger-action`、hover、pressed、`--ledger-text-on-action`；深色动作底色变浅时仍使用配套前景。
- 选择与焦点：selection、selection-text、selected-control、focus-ring。
- 反馈：success/warning/error/info 的 text/surface/line 三件套。
- 财务：income、expense、transfer、neutral、unknown；不以提交成功颜色替代收入口径。
- 图表：series-income/expense、series-1 至 series-6、chart-grid/axis/tooltip/empty。
- 几何与动效：card/control/dialog radius、control-height、motion-*、ease-*。

Tailwind `primary`、`on-action`、Nuxt UI `--ui-*` 和现有 `--fp-*` 都向这些角色单向映射。旧别名保留兼容；不要为新代码新增一套色值或依赖另一套颜色模式管理。

普通内容卡使用清晰表面；导航和浮层使用受控玻璃表面、backdrop 与阴影。页面布局工具类可以留在页面，不需要为每一段类串增加空组件。

## 公共控件

继续通过现有 `AppDialog`、`OptionPicker`、`SelectionControl`、`FinancePage`、`uiClasses.ts` 和 `formStyles.ts` 组合页面。公共组件只接收属性、事件和插槽，业务加载、草稿及命令由所属模块负责。

- 按钮使用 primary/subtle/danger 等有限变体；disabled、loading 使用真实属性，不只降低透明度。
- 字段连接 label、description、error，并在无效输入上设置 `aria-invalid`；错误不清空用户输入。
- 弹窗保留 busy、取消、标题焦点、嵌套 Escape 和关闭后的焦点恢复。
- 选择控件保留搜索、空态、键盘与原始选项 value；不能通过显示颜色改变业务值。
- Toast 传送到 body，直接消费根状态角色；减少动态时停止其位移动画。
- 不可点击的数据卡不添加误导性的 hover 位移；动画不决定保存、提交或草稿清理。
- Tailwind 4 的 `translate-x-*` 改变独立 `translate` 属性；需要位移过渡的共用样式同时覆盖 `transform` 和 `translate`，不能只用内联 transform 的测试替代正式消费者。

组件状态展示使用 `web/e2e/theme-controls-readonly.e2e.ts` 的内存挂载入口，以及 `design-system/*mounted.test.ts`。没有向生产导航加入测试页面。

## 外观读写与兼容

新记录为 `personal-ledger:appearance:v1`，结构为 `{ version: 1, revision, value: { themeId, mode } }`。

1. 读取新记录优先；不存在时只读旧 `theme`，不自动迁移或写回。
2. 损坏、未知版本、存储不可用返回明确状态，原记录不覆盖。
3. 已知格式的未知主题 ID 保留，显示 classic 兼容外观；用户明确选择受支持主题后才允许替换。
4. 应用时带编辑开始的 expectedRevision，在合作标签写锁内比较并单次写新键。
5. 旧 `theme` 保持原字节，不镜像双写。合作标签页更新时保留本页预览，阻止过期覆盖。
6. Store 的 `applyAppearance()`、`setPreference()`、`toggle()` 都返回 `Promise<AppearanceWriteResult>`；必须等待并区分 saved/conflict/failed。不要把 Promise 真值当成保存成功。
7. 保存期间禁止重复发起。主题切换不重建路由、Query Client、表单或编辑器，不发起业务请求。

首帧在主脚本之前读取相同格式，并通过 `appearanceBootstrap.test.ts` 与运行时解码的兼容矩阵核对。主题 CSS 在首帧可用，不复制到启动脚本中。

T2a 回退基线只读取新格式；有效新记录存在时禁止回到只写旧 `theme` 的入口。回退不删除 envelope，不清空旧配置或账本。

## 检查

```bash
pnpm --dir web test
pnpm --dir web build
pnpm --dir web lint
pnpm --dir web verify:themes
pnpm --dir web verify:loading
pnpm --dir web verify:brace-depth
pnpm --dir web verify:attachments
pnpm --dir web verify:contracts
pnpm --dir web verify:architecture
```

`verify:themes` 检查角色、元数据、映射和不透明色对；它不证明渐变、半透明浮层、历史内容或全部业务页面达到对比度要求。classic 的旧兼容色对差距单独记录，不据此降低新主题标准。

浏览器测试必须显式设置 `LEDGER_WEB_E2E_BASE_URL=http://127.0.0.1:30550`，使用已核验且全面拦截 API 的 fixture 测试文件。禁止直接把全部历史写入测试指向真实主账本。日常真实页面复核保留用户当前数据与偏好，不启动第二套服务。

本批验证、日志、兼容限制与 T2a 回退证据见 `docs/quality/2026-11-05-theme-t0-t3.md`。
