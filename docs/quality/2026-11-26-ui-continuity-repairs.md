# 界面连续性修复与验收记录

创建：2026-11-26。范围：`kubai-ui-continuity` 诊断中的 10 项连续性改造。保留现有 Demo 数据、附件、主题、路由语义、业务提交规则和用户配置；没有新增依赖、数据库变更或财务写入。

## 实施结果

| 场景 | 处理 | 验证 |
| --- | --- | --- |
| 交易行 → 编辑弹层 | 列表行作为源元素，弹层作为目标元素；打开时移除源名称，关闭时恢复源名称，避免 View Transition 重名 | Chromium E2E：打开、关闭、焦点恢复 |
| 首页最近交易 → 编辑弹层 | 首页 widget 与日期交易共用同一套源行/弹层协调；不改变交易提交 | Chromium E2E：打开弹层与共享过渡调用 |
| 账户卡/选择 → 账户流水 | 账户切换在账户页内使用卡片到内联流水标题的连续关系；不新增路由 | Chromium E2E：切换后标题更新、过渡调用 |
| 导航 → 页面 | 页面内容使用方向化 `page-continuity-forward/back`；桌面导航和 rail 的选中指示器沿用既有动画 | `WorkspaceLayout`、`interaction.css`；allpages 24 项 |
| 首页 widget → 对应页面 | 首页 widget 标题作为源、目标页 `FinancePage` 标题作为目标；按账户/页面生成稳定名称 | Chromium E2E：首页 → 统计；allpages |
| 搜索/筛选 → 结果 | 筛选按钮沿用既有 AppDialog CSS 动画进入面板，应用后筛选摘要承接；列表行在原查询下用 FLIP 移动。弹层不叠 View Transition 名称，避免 modal 与摘要重名 | Chromium E2E：打开、应用、摘要；`transaction-filters-readonly` 6/6 |
| 统计/家庭/预算排行 → 明细 | 使用路由适配组件，不再让 RouterLink 默认导航和自建导航叠加；一次点击只产生一次 push | Chromium E2E：统计、预算各一次 push；现有家庭/统计源码复核 |
| 物品列表 → 物品详情 | 物品行到详情弹层使用同一源/目标名称；关闭恢复行焦点 | Chromium E2E：物品详情、关闭 |
| Flutter 交易行/首页交易 → 记账弹层 | 新增共享 sheet 入口和 Hero 身份；交易详情与首页最近交易改用同一嵌入表单 | Flutter widget tests；`QuickTransactionPage` 进入弹层 |
| Flutter 主底栏/rail 与分支 | 底栏新增会移动的选中指示器；分支内容使用方向化淡入位移，保留 IndexedStack 状态 | `main_shell_widget_test.dart`：指示器移动、200% 动态字体、宽屏 rail |
| Flutter 金额数字 | 金额使用可中断数值动画；减少动态时立即呈现最终值；语义始终暴露最终金额 | `animated_money_text_test.dart` 4 项 |

## 关键边界

- 所有 View Transition 失败或浏览器不支持时，直接执行状态更新；减少动态时不启动共享动画。
- 正在进行的过渡不会阻塞下一次输入；新操作直接提交状态，避免旧快照占用。
- 弹层、列表和页面只改变呈现连续性，财务版本、幂等 key、错误提示、焦点恢复和业务可见状态不由动画决定。
- 设备宽度 `320/390/768/1440px`、明暗主题、键盘 Escape、快速重复点击和减少动态已覆盖或保留在既有验收中。

## 本轮证据

主环境 `http://127.0.0.1:30550`，同一 `30551` Go API；真实 Demo 数据只读，无真实财务写入：

- `web/e2e/ui-continuity-readonly.e2e.ts` Chromium **10/10** 通过。
- `web/e2e/allpages-layout.e2e.ts` Chromium **24/24** 通过，覆盖真实登录、320/390/768/820/900/1440px、导航、账户、分类、交易、预算、负债、家庭、AI、设置及焦点。
- `web/e2e/analysis-drilldown-readonly.e2e.ts` Chromium **10/10** 通过；`transaction-filters-readonly.e2e.ts` Chromium **6/6** 通过，覆盖筛选历史、失败重试、键盘和预算/家庭/统计钻取。
- Flutter 全量测试 **557 项通过、1 项跳过**；定向连续性测试 45 项通过，`flutter analyze` 无问题。
- Web 全量 Vitest **1778/1778** 通过（`--maxWorkers=2`）；`build`、`lint`、主题、加载、契约、架构、附件和花括号检查通过。

主环境开发服务器已验证只使用 `30550` 与配套 `30551`。仓库内遗留的 `web/prototypes` 不是应用入口，Vite 的依赖扫描入口被收窄为 `index.html`，避免旧原型缺失组件阻塞开发优化；该配置不参与生产产物。

## 未作为保证的事项

- 本轮没有在主账本执行真实新增、编辑、删除、导入、恢复、通知测试或 AI 生成；交互使用内存 fixture 或在主环境只读打开后取消。
- Flutter 的 Android/iOS 真机手势与滚动性能未因本轮连续性改造重新进行设备验收；组件测试不能替代真机体验。
- 浏览器覆盖以列出的套件为准，未把所有历史 E2E 当作本轮回归证据。
- `finance-polish.e2e.ts` 依赖 `LEDGER_WEB_E2E_ISOLATED=1` 的隔离写入环境，本轮未在真实主账本上启动该套件；不把未运行结果算作通过。
