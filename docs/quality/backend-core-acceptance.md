# 后端核心治理与验收

## 第五批：大账本 CSV 读取与分配成本（已验收）

2026-11-06 用户授权优化 CSV 分页成本及内存分配，兼容旧导出行为，补齐并发、取消和 PostgreSQL/MySQL 回归。沿用唯一 `30550/30551` 主环境；大规模造数和故障测试只写临时测试库，真实 Demo、配置、附件和 API 不迁移。证据目录：`/Users/sky/.codex/visualizations/2026/11/06/backend-csv-scale-governance/`。

| ID | 本批切片 | 状态与保证边界 |
| --- | --- | --- |
| B21 | CSV 去除逐页 COUNT/OFFSET 和完整关联预加载 | 通过；同一只读快照中执行单次有序 SELECT，投影仅包含 CSV 所需字段，逐行扫描和复用 CSV record |
| B22 | 旧 CSV/JSON 兼容 | 通过；保留旧列序、仅日期格式、system 记录和完整 JSON 字段；旧处理器本来未注册为当前路由，本批不新增入口 |
| B23 | 大记录组、并发、取消与失败恢复 | 通过；三库各 10,003 条相同时间戳记录，筛选并发、单请求取消及连接恢复；晚扫描失败不发布半份 CSV |
| B24 | 性能、资源、工程门禁与独立复审 | 通过本批范围；三次基准、全量三库、最终恢复屏障三库 race、覆盖率与构建通过；测量边界见下 |
| B25 | 同一主环境更新、真实下载与数据配置保全 | 通过；原 30551 实例更新，30550 真实下载与更新前字节一致，六页面两宽度读取及数据/配置摘要一致 |

### 方案与兼容

- 选择单条 SQL 的 `database/sql.Rows` 顺序读取，避免大 OFFSET 的重复扫描、每页 COUNT、GORM 完整交易模型及关联切片分配。没有新增索引、schema、数据库游标字段或 HTTP 参数，也无需将不同数据库精度的日期转为分页游标后再比较。
- 范围仍由现有查询构建器控制；交易软删除及所有者过滤不变。分类使用历史名称，账户排除软删除但包含归档记录，两处 JOIN 均检查关联所有者；筛选转入账户时仍输出原账户名称。
- 主 CSV 保留 BOM、列序、分钟精度日期、原金额归一化、转义和三字段降序；旧 CSV 保留账户在金额之前、仅日期、旧金额格式、仅按日期降序及包含 system 的行为。旧 JSON 保留全部交易字段和关联，不以 CSV 投影替代；只补传播请求 context。
- 两种 CSV 共用生成后发送策略：取消、查询、扫描或写入失败不发布暂存文件。发送后取消仍可能得到 200 和短正文，原 `Content-Length` 可用于检测；不承诺网络发送本身原子完成。
- 应用逐行读取不表示数据库执行阶段无需排序空间；大导出仍占用一条连接、数据库快照和暂存磁盘。Windows 继续沿用既有内存暂存；`ExportTransactionsCSV() []byte` 的兼容返回值与旧 JSON 仍随输出增长，本批不改变这些契约。

### 同条件性能基线

原 `BenchmarkLedgerExportScale`，Apple M4 Pro/macOS、SQLite 临时库；1 万/10 万条、单账户、无分类关联、短备注，生成到 `io.Discard`。前后均 `-benchtime=1x -count=3 -benchmem`，表为三次中位数；造数不计入 benchmark 计时。不是主 Demo 压力测试，也不是跨库、磁盘、HTTP p95 或峰值内存测量。

| 规模 | 原生成耗时 | 新生成耗时 | 原累计分配 B/op | 新累计分配 B/op | 变化 |
| --- | --- | --- | --- | --- | --- |
| 10,000 | 72.63 ms | 14.22 ms | 51,687,768 | 1,904,976 | 耗时减少 80.4%，累计分配减少 96.3% |
| 100,000 | 4,227.95 ms | 149.61 ms | 516,742,848 | 18,482,712 | 耗时减少 96.5%，累计分配减少 96.4% |

原始样本见 `benchmark-before.log`、`benchmark-after.log` 和 `benchmark-summary.json`；10 万新样本范围为 143.37—173.12 ms。`alloc-*-focused.txt` 只查看导出调用栈，避免把 pprof 中包含的 fixture 构建分配当作导出；旧热点为反射切片/对象及关联 identity map，新热点主要是驱动逐行转换和格式化。

### 验证记录

- `red-corrected.log`：单次投影约束在旧实现失败；旧 CSV 和 JSON 忽略已取消请求的反例失败。旧 CSV/JSON 内容属于先建立的兼容特征测试，新增跨库场景为实现后回归，不虚称全部先 RED。
- `focused-final.log`：主/旧 CSV、JSON、日期、转义、扫描错误、取消、发送失败及暂存文件策略通过。过时的“第二页失败”注入改为真实晚行金额扫描失败，继续断言已经产生前序内容且 HTTP 不发布半份 CSV，没有删除失败保证。
- `full-matrix.jsonl`：初次全量三库通过。随后 `final-matrix.jsonl` 的新增大记录并发测试在 PostgreSQL/MySQL 立即检查 InUse 时观察到 1，原失败证据保留，没有通过删除断言掩盖。
- Go `database/sql` 在 context 取消后可能异步回滚，事务已标记结束与连接归还存在短暂间隔。恢复测试改为独立期限下实际回读 10,003 行，再检查 InUse=0；独立复审进一步指出，单设 MaxOpenConns=1 可能留下 idle 旁路。因此最终测试先 SetMaxIdleConns(0) 排空旁路，再收窄单连接池，并保留 2 秒超时及终态零占用断言。生产实现没有因该测试竞争而改动。
- `final-reviewed-matrix.jsonl`：全量 SQLite/PostgreSQL/MySQL **1,050 个顶层测试、3,308 个含子测试通过事件，0 失败、0 测试跳过**。该运行编译时恢复探针尚未加入排空 idle；应用代码与最终版本相同。最终严格屏障测试另由 `cursor-recovery-barrier-race-matrix.jsonl` 在三库各连续三轮 `-race` 实跑通过（39 个含子测试通过事件），包括全部九次 10,003 行并发导出。全量运行曾观察到瞬时 InUse=1 后恢复；严格屏障三轮未强制复现该瞬时时序，不能称为所有驱动清理时序的穷举证明。
- `coverage.log`：总覆盖率 76.7%、repository 92.4%、handler 70.7%、observability 90.0%，原门槛全部通过。`race.log` 覆盖仓储/服务/Handler 的主要导出失败和兼容路径；最终严格屏障由上述跨库 race 日志补充。`go vet ./...`、本机构建、Windows `CGO_ENABLED=0` 交叉编译、原性能门禁和差异检查通过；Windows 仍未做真机运行。
- 独立只读复审核实生产实现无确定性产品缺陷，并发现和推动关闭恢复测试的即时计数及 idle 旁路问题。最终结论与差异索引见 `review-final.md` 和最终任务差异。没有驱动级独立 `Rows.Close` 故障注入，不能表述为所有驱动故障已实测。

### 主环境与保全

- `deployment.json`：本机新二进制运行于原 `30551`，`30550` Vite 持续运行，代理健康、schema16、外键违规0；没有第二套账本或预览服务。回退二进制保留在本批证据目录 `ledger-server-before`，回退不覆盖数据库。
- `live-download-result.json`：真实点击“导出年度 CSV”完成下载，按钮恢复可用；下载与 API 均为 **464 字节**，与更新前 CSV 逐字节一致。明细、账户、预算汇总、统计概览及年报的响应业务正文前后一致；比较排除 Date 等传输头，证据文件不保留请求认证配置。
- `live-pages.json`：首页、明细、账户、预算、统计、年报在 **1440/320px 共12组**真实读取正常，无可见 alert 或横向溢出；代表截图为 `live-report-1440.png`、`live-report-320.png`。这不是全站 UI 回归，也不是大账本 HTTP 压测。
- `demo-before/predeploy/postdeploy/after.json`：31 个业务/配置表行数与内容、附件/备份和已存在的 `backend/config.yaml`、`.env` 两个配置文件摘要一致；schema16、外键违规0。候选初始化配置文件本轮不存在，未将其计入文件摘要。认证会话及登录时间未混入财务保全指标。`preferences-result.json`：旧 theme、首页及导航 localStorage 原字节一致。代理浏览器任务已结束，用户原页面保留。

本批未改 schema、HTTP 路由/字段、Flutter、认证或主题，未迁移、填充或清理真实财务数据，未暂存/提交 Git。专用测试数据库容器由原矩阵脚本清理，不操作其它项目容器。主环境仅作真实读取和下载；大规模并发、取消、损坏行及失败恢复来自临时测试库。

后续资源边界：数据库排序/快照与磁盘暂存的峰值成本、真实 HTTP 并发吞吐及跨库大规模性能仍未测量；Windows 内存暂存和旧 JSON 全量读取仍随结果增长。不要把本批约96%的累计分配改善解释为所有部署环境的峰值内存改善。

## 第四批：核心读取取消与 CSV 导出（已验收）

2026-11-06 沿用用户批准的后端治理及下一批方向，处理核心只读路径的请求取消、交易 CSV 导出与可复现性能基线。保留财务写入、认证、数据库 schema、HTTP/Flutter 字段、真实账本数据与外观配置。证据目录：`/Users/sky/.codex/visualizations/2026/11/06/backend-cancel-export-governance/`。

| ID | 本批切片 | 状态与保证边界 |
| --- | --- | --- |
| B16 | 明细列表、筛选汇总及 MySQL 标签能力探测的请求取消 | 通过；查询、关联预加载及末次 SQL 后取消不返回部分结果；非取消的能力缺失仍为 422 |
| B17 | 统计概览、分类、趋势、资产趋势，以及年报和年份的请求取消 | 通过；请求使用独立仓储上下文，统计的 11 个 SQLite SQL 取消点有完成标记和反例对照 |
| B18 | Web/Flutter 共用交易 CSV 的逐页生成、错误处理和一致性 | 通过；三库验证分页内容及并发写入快照，取消后单连接池可继续读写；发送前失败不发布半份 CSV |
| B19 | 有明确数据规模的列表、聚合及 CSV 生成基准 | 通过；记录 1 万、10 万条合成数据与样本条件，不把累计分配或仓储耗时称为峰值内存或 HTTP p95 |
| B20 | 回归、独立复审与 30550 真实数据读取 | 通过；完整三库矩阵、覆盖率、定向 race、构建及主环境读取证据如下 |

### 实现与验证

- 明细列表与统计服务按请求克隆仓储上下文，不修改共享仓储；保留原服务直接调用时仓储已有的 context。列表在预加载失败时返回 `nil/0/error`，MySQL 标签能力探测保留取消和超时错误，不把它们误报为能力缺失。
- 年报、可选年份和主要 CSV 接口接收请求 context。CSV 沿用原 BOM、字段、过滤、历史分类、排序、日期和金额格式；使用只读一致性快照逐页生成，等生成成功后才发送。生成中断或后页失败返回错误，不将已暂存的数据作为成功下载。正常发送前设置完整长度，发送中断仍可能出现 200 加不完整正文，客户端需依据协议检测短响应。
- macOS/Linux 等支持打开后 unlink 的平台先删除临时文件目录项，再写入 CSV；unlink 失败时不写入财务内容。Windows 选择内存暂存，不创建 CSV 临时文件，但其内存仍随整个 CSV 增长。Windows 仅完成源码交叉编译与内存策略测试，未做真实 Windows 运行验收。若创建后的 unlink 和清理均失败，可能留下空文件，不包含本次 CSV 内容。
- SQLite 并发反例在旧实现中复现分页重复；新实现导出期间的并发插入不改变本次快照，写入本身仍可完成。PostgreSQL 16、MySQL 8.4 的同场景及取消后单连接池恢复均通过。快照在首次实际读取时确定，生成阶段占用连接和快照，慢磁盘或大导出会延长该占用；已绑定外层事务的 repository 会被现有快照 helper 拒绝。
- `final-matrix.jsonl`：最终代码的 SQLite、PostgreSQL、MySQL 全量矩阵 **1043 个顶层测试、3283 个含子测试通过事件，0 失败、0 跳过**。其中 `TestExportServerContextAndPages/postgres`、`/mysql` 均实际通过，覆盖并发插入、取消后连接恢复及标签能力探测取消；标签探测在 SQL 执行前注入取消，不代表服务器端活动 SQL 中断已实测。
- `coverage.log`：总覆盖率 76.6%、repository 92.2%、handler 70.0%、observability 90.0%，全部通过原门槛。`final-race.log` 覆盖本批关键 Handler/Service/Repository；统计直接调用与独立数据库 context 另做定向 race。`go vet ./...`、本机 Go 构建、Windows `CGO_ENABLED=0` 交叉编译、`performance-gate-final.log` 和差异检查通过。
- 独立复审发现并关闭非法日期误报 500、后页失败证据、临时 CSV 残留策略、明细末次 SQL 取消、MySQL 取消误报 422、仓储部分结果及统计 SQL 中断测试假阳性。复审后的回归包含真实 RED/GREEN 或明确标注的完成标记控制实验；并发快照的 SQLite 反例先失败后通过。

### 性能基线

`scale-benchmark-final.log` 使用临时 SQLite、单用户单账户、单线程和预热查询，每项 5 次；计时不含建库和造数：

| 合成交易数 | 六月支出列表首页 50 条 | 六月收支聚合 |
| ---: | ---: | ---: |
| 10,000 | 约 0.57 ms/op | 约 0.23 ms/op |
| 100,000 | 约 2.03 ms/op | 约 3.09 ms/op |

`export-benchmark-final.log` 测量同一服务的 CSV 生成到 `io.Discard`，不含暂存磁盘、HTTP、网络和浏览器下载；每个规模只有 1 次计时：1 万条约 **99 ms**、累计分配约 **51.6 MB**；10 万条约 **4.86 s**、累计分配约 **515.9 MB**。这些是 `B/op` 累计分配，不是峰值占用。现有分页仍逐页 Count 和 OFFSET；数据增长后的耗时及分配值得进一步剖析，不能仅凭本次单样本归因或声称已完成大账本性能优化。

### 主环境与保全

- 同一 `30550` 前端与 `30551` API 持续作为唯一验收环境；新后端编译后替换原实例，健康检查正常、schema 16、外键违规 0。前态二进制保留在证据目录 `ledger-server-before`；如需回退只替换本批代码/二进制，不恢复数据库覆盖新账。
- `live-before-authenticated.json` 与 `live-after-authenticated.json` 的 10 项真实读取（明细、筛选汇总、CSV、年报、年份、四项统计、预算）状态及响应体摘要一致；年度报告页面实际下载的 CSV 前后均为 464 字节且 SHA-256 相同。没有在真实 Demo 执行财务写入、失败注入或并发插入。
- `demo-before.json` / `demo-after.json` 对 28 张非敏感业务/结构表逐行摘要一致；用户、令牌、通知设置和系统设置等敏感表没有逐行读取。主题及工作区 localStorage 原值摘要、`backend/config.yaml` 哈希不变；本轮前后附件与备份目录均无文件。
- `live-pages-settled.json` 对首页、明细、统计、年报、预算在 1440/320px 读取真实数据，有限动画结束后均无可见 alert 或页面级横向溢出。首次从宽屏切到 320px 的动画中曾短暂测得 346px，稳定后为 320px；不据此宣称过渡全过程无溢出。

未完成范围：其它业务和认证中间件的 HTTP 取消传播、真实 TCP/HTTP2 断连及代理传播、PostgreSQL/MySQL 活动 SQL 的服务器端中断、Begin/Commit/Rollback 故障注入、旧 `/transactions/export` 全量内存路径、浏览器 Blob 全量内存、年报多查询一致性、恢复代际，以及旧 `Amount` DTO 的全面退役。未进行真实账本写入端到端、生产切库或生产性能验收。

## 第三批：核心金额与聚合边界（已验收）

2026-11-06 用户授权继续其它核心模块整数金额、统计/预算等聚合边界与异常回滚测试。沿用前两批 JSON、SQL、幂等、版本和数据兼容约定。只读核验同一 30550 / 30551；故障测试使用临时数据库，不修改 Demo、配置、主题、schema 或 HTTP 契约。

本批证据：`/Users/sky/.codex/visualizations/2026/11/06/backend-aggregate-governance/`。已记录365个源码/脚本/验收文件的任务前字节及哈希，原有554项工作区状态、31表及配置文件摘要。不能用前两批绿色结果代替本批验证。

| ID | 本批切片与完成条件 | 状态 |
| --- | --- | --- |
| B11 | 借贷本金、累计已还、还款与撤销 checked 计算；后序失败整笔回滚、原请求重试 | 通过；原 key/hash、完整 raw snapshot 回滚、合法旧 clamp 与 MySQL 零变更行均有回归 |
| B12 | SQL 分类/成员/日期/报告聚合逐分精确，越界、数据库失败及取消不发布部分金额 | 通过；12类 SQL 查询两库异常与正向恢复，另含 SQLite SUM int64 溢出及部分结果丢弃 |
| B13 | 预算与家庭多桶累计、剩余、每日可用及比例的边界；保留生效月和消费口径 | 通过；预算原始额度及月版本、成员/分类累计、未知额度语义保留 |
| B14 | 账户、净值、年报及报告上下文的累计与差额，不把非法金额当零或完整结果 | 通过；净值声明插入后的异常整笔回滚，源金额及年报/AI快照均先校验 |
| B15 | 定向和全量检查、独立复审、30550真实读取及数据/配置保全 | 通过；1009个顶层测试，主环境9入口两种宽度与原数据核对 |

执行顺序：先独立反例，再最小修复，完成定向回归后整体验证；写入不在主 Demo 注入极值或故障。回退只针对本批源码与二进制，不还原数据库覆盖新账。

### 实现与证据

- 新增 `money.ExactAmount` 仅用于严格 SQL 读取，先验证原始整数分，再确认能逐分往返现有十进制模型；SQL NULL 的空聚合仍为零。原 `Amount.Scan`、两步归一化、JSON 和 hash 保留，新增 `DivideChecked` 保持原按分四舍五入规则。普通合法大额仍可读，不能表示的历史值明确报错，不自动修写数据。
- 分类、成员、日/月/年、年报、账户变化和明细筛选汇总使用严格扫描。SQL、扫描、取消或计算失败不返回局部金额；未把全部交易加载到 Go 替代 SQL 聚合，也没有新增逐行查询。筛选 Min/Max 金额不再把 NaN/Inf 当作零。
- 预算和家庭的跨桶累计、余额和日均改为 checked；预算原始额度及生效月版本严格读取，原未知/停用/试算依据不变。账户摘要及历史账户/日志快照直接核验原始分值，归属、归档、软删除、日期边界和消费贡献表达式保持原有语义。
- 扩展净值的账户、借贷、独立计划和提醒源金额严格读取；无法表示的计划分项合计仍显示未知并保持 pending。加入应收/应付导致汇总失真时，事务内已插入的确认记录也回滚，原 source/revision 请求仍可重试。年报和 AI 报告上下文不发布舍入后的错误结余或剩余额度；主环境未触发 AI 生成。
- 借贷还款、累计及撤销使用整数分边界与原值条件更新，缺失归属或失真的历史交易不能直接退款。保留原合法 clamp、结清和已软删除借贷的撤销规则。额外修复 MySQL 固定 `updated_at` 时合法零变更被误报冲突：仅余额、累计、结清状态均未改变时，按完整原值和归属条件回查；原比较失效仍拒绝并回滚。

| 验证 | 本批证据 |
| --- | --- |
| 真实反例 | `core-red.log`、`report-red.log`、`net-worth-source-red.log`、`filter-red.log`；统计 `stats/red.log` / `stats/baseline-red.log`，借贷 `lending/red-corrected.log`。借贷修正样例后的 RED 使用只读 before overlay，不回滚工作区；开发中的编译/观察器错误不算 RED |
| 定向修复 | `core-report-green.log`、`filter-green.log`、`stats/green.log`、`lending/green.log` 和 `lending/directed.log`；新 Divide helper 的直接单测是实现后补测，不虚称独立 RED |
| 两库聚合与回滚 | `aggregate-matrix-reviewed.jsonl`：两库12类查询异常与逐项金额/日期/ID/count恢复、额度剩余、净值声明后序回滚及原请求重试；`lending-zero-change-red.log` 实际复现 MySQL 零变更误冲突，`lending-zero-change-final.log` 确认修复后退款、借贷余额及累计均正确 |
| CAS 不放宽 | `lending-zero-comparison-green.log`：在同一事务内使原金额比较失效，仍拒绝零 clamp 并恢复全部原始记录 |
| 最终全量 | `full-matrix-reviewed.jsonl` / `test-summary-final.json`：1009个顶层测试通过，3163个含子测试通过事件，0失败、0跳过；新增最终 clamp 字段断言另经两库定向复测 |
| 覆盖率 | 原 `check-backend-coverage.sh` 门禁通过；最后修复后 `reviewed.cover` 总76.5%、仓储92.1%、handler68.7%、observability90.0%，未降低66/90/60/85门槛。仓储新增校验扩大了分母，未声称覆盖率逐批单调增加 |
| 静态/构建/race | `vet-reviewed.log`、`build-reviewed.log` 退出0；`race-final.log` 三包整数边界、`race-reviewed.log` 最后撤销修复定向 race 通过；格式及 diff 检查通过 |
| 性能 | 原 `check-backend-performance.sh` 通过，`performance-first.log` 列表约1.31ms、月汇总约1.28ms，各5次仓储 benchmark；不是HTTP p95或完整数据规模证明，不声称本轮加速 |
| 真实主环境 | `deployment.json` / `deployed-production-hashes.json`：最终新二进制在原30551，同一30550持续运行；`live-pages.json` 的首页、账户、明细、预算、统计、家庭、年报、借贷、负债共9入口覆盖1440/320px，18项无可见错误/横向溢出 |
| 真实业务读取 | `live-api-before/after.json` 五项 API 指标完全一致；统计/家庭/年报仍为收入¥10,000、支出¥399.50、结余¥9,600.50，账户/扩展净值¥14,900.50。`live-budget-drilldown.txt` 证明从10月预算进入实际明细下钻，4条消费合计¥399.50 |
| 数据和配置 | `preservation-final.json`：31表行数与原始内容、配置、附件/备份、schema16及外键检查保全；主题/外观/工作区 localStorage 原字节一致，HEAD/index及范围外源码未改 |

独立复审本批 Spec PASS / Quality PASS；补测发现的 MySQL 零变更 P2 经实际两库 GREEN 和 scoped 复审关闭。复审者使用独立上下文、只读 before/after，并独立跑 SQLite 定向回归；共享 DSN、主环境和全量计数由主代理验证，不冒称复审者重复跑全部环境。

主环境仅进行真实读取和导航，不执行高额注入、借贷还款/撤销、净值确认或 AI 生成。写入、故障、回滚、并发和原请求重试来自临时测试库；不把它们报告成真实 Demo 财务写入端到端。一次只带 `with_summary` 的手工页面 URL 被前端按既有规则拒绝，随后改用真实预算下钻链接验收；没有放宽页面校验来使测试通过。

最终前后端保持运行，代理浏览器任务已结束；专用 PG/MySQL 测试容器已清理，其它项目实例未操作。没有 schema、HTTP/Flutter、认证、主题或数据迁移，没有 Git 暂存/提交。前态二进制保留在 `output/dev/ledger-server.before-aggregate-20261106`，回退不覆盖数据库。

下一批边界：旧 `Amount` DTO 和兼容 helper 尚未整体退役；HTTP 请求取消贯穿、流式导出、恢复代际及有明确数据规模的压力/资源验收仍另行推进。仓储 context 取消测试不等于所有 HTTP Handler 已传播请求 context；本批跨库通过不等于生产切库、运维或所有故障组合验收。

## 第二批：债务与提醒金额边界（已验收）

用户于2026-11-06明确授权：受管债务、提醒本金、累计已还及撤销的整数金额/回滚边界；补齐仓储90%门槛；实跑 PostgreSQL/MySQL；主环境验证并保留数据配置。沿用下方第一批兼容规则，不改变HTTP、schema、认证或主题。

本批证据：`/Users/sky/.codex/visualizations/2026/11/06/backend-liability-governance/`。`before/`、`baseline.json`保留354个任务前源码/记录/脚本，`demo-before.json`保留31个业务/配置表、schema16和文件摘要。复用已有 `30550` 和 `30551`；故障及跨库验证仅使用临时测试库，专用容器结束后移除，不触碰其它项目的Docker实例。

| ID | 本批验收 | 状态 |
| --- | --- | --- |
| B06 | 受管债务本金/利息/待分配/累计与撤销 checked 计算，CAS、key、效果记录一致 | 通过；创建、付款、分配替换、级联撤销、原请求重放及全部原金额列 CAS |
| B07 | 提醒本金、利息、账户累计已还和撤销，越界/损坏证据不静默截零 | 通过；累计范围、逐分无损、来源账户日志、失败回滚和原 key/交易重试 |
| B08 | 仓储功能与失败分支补齐，保持90%门槛 | 通过；72.5% → 92.7%，未降低门槛 |
| B09 | PostgreSQL16/MySQL8.4真实隔离测试，0-delta/锁/回滚/旧契约 | 通过；实测 PostgreSQL 16.14、MySQL 8.4.9，最终全量无跳过 |
| B10 | 全量检查、独立复审、最终30550真实读取与数据/配置保全 | 通过；下列证据和保证边界适用 |

### 本批实现与兼容边界

- `money.FromMinor`、`Amount.AddChecked/SubChecked` 用整数分计算，写回现有 DTO 前验证逐分往返；无法保留最后一分时拒绝。保留旧 DTO 的双步归一化、十进制 JSON、SQL 整数分和幂等哈希规则；例如旧 `0.105 → 11分` 行为不变。不把本批说成全项目已移除浮点类型。
- 受管债务的计划、账户、分配、投影、凭据及撤销接入 checked 运算。计划比较4个原金额列及 version，账户比较5个原金额列；旧 SQL 值若经兼容类型读取失真，条件写入拒绝覆盖原事实。合法贷方余额和待复核负值语义保留。
- 提醒付款与撤销检查本金、利息、累计已还和关联账户；失败后现金、债务、提醒、交易、日志与幂等 claim 整笔回滚，不静默截零。已有成功请求先按原 key/payload 重放，严格校验仅用于新写入。
- 公共日志从 SQL 直接读取整数分，检查原余额及新余额能否无损表示，修复来源账户余额与日志可能相差一分的问题。原子性测试观察点随校验前移到原始余额读取处，保留前序效果、完整回滚、原请求重试断言。
- MySQL 仅在账户金额 effect 全为零时，允许 `RowsAffected=0` 后按完整原金额、归属和软删除条件回查；非零变更仍不能绕过 CAS。固定时间戳的受管债务纯现金利息付款与撤销均已实测。
- 只新增5个仓储行为测试文件，覆盖预算生效月/版本/冲突、历史分类引用和归属、明细筛选/排序/条件删除、排序回滚/取消/错误传播、AI 报告中断恢复与防重复派发。属于既有行为补测，不虚称先 RED。
- `verify-database-matrix.sh` 的 MySQL readiness 改为测试用户实际执行 `SELECT 1`，不再依赖可能在拒绝认证时仍报 ready 的 `mysqladmin ping`。本轮完整矩阵使用显式专用 DSN；readiness 命令另经真实 MySQL 执行，未额外启动第二个账本/API。

### 最终验证证据

| 验证 | 结果与证据文件（均在本批证据目录） |
| --- | --- |
| RED → GREEN | `reminder-red.log`、`reminder-undo-red.log`、`reminder-history-red.log`；`debt/red.log`、`debt/red-historical-retry.log`；修复后对应定向用例通过 |
| 独立复审反例 | `review-cash-red.log` 复现来源账户日志差分；`review-zero-red.log` 复现 MySQL 固定时间纯利息误冲突；`review-green.log`、`review-zero-green.log` 通过，两项 P2 复审关闭 |
| 全量三数据库测试 | `full-matrix-reviewed.jsonl`、`test-summary-final.json`：972个顶层测试通过，2897个含子测试通过事件，0失败、0跳过；SQLite 临时库与实际 PG/MySQL 测试库分别执行 |
| 跨库新增场景 | 两库各7项：受管累计越界/失真、提醒越界后原 key 重试及撤销、提醒与账户最后一分撤销、固定时间受管纯现金利息、并发提醒纯利息重放 |
| 覆盖率门禁 | 原 `check-backend-coverage.sh` 全部门槛通过；最后修复后 `final-reviewed.cover` 再测总76.0%、repository92.7%、handler68.7%、observability90.0%，对应最低66/90/60/85均通过 |
| 静态、构建与竞态 | `go vet ./...`、`go build ./cmd/server`、`git diff --check` 通过；`race-reviewed.log` 金额/债务/提醒/原子性/原请求并发定向 race 通过；仓储另经完整 race 通过 |
| 性能 | 既有 `check-backend-performance.sh` 通过；本轮仓储列表约1.30ms、月汇总约1.70ms，仅各5次 benchmark；不是 HTTP p95，也不宣称性能提升 |
| 主环境 | `deployment.json`：最终二进制运行于原30551，Vite原30550持续运行。`live-pages.json`：首页、账户、明细、预算、分期、提醒、借贷、账户流水共8入口的1440/320px读取检查；原分期凭证可打开关闭 |
| 数据与偏好保全 | `preservation-final.json`：31表原始行数/内容、附件/备份、配置一致，schema16、外键违规0；`preferences-before/after.json`：主题/外观/工作区 localStorage 原字节一致 |

独立复审最终为本批切片 Spec PASS / Quality PASS。新增仓储测试和财务原子性观察点经独立检查，未缩减原断言。完整跨库与主环境结果由主代理执行，不冒称独立复审者重复执行。

主环境保留原有7个账户、5条明细、账户净值¥14,900.50及当前月总预算¥4,000。现有 Demo 无进行中的分期和提醒，所以**主环境仅证明真实读取、空态及现有凭证兼容；付款、撤销、溢出、并发和失败恢复由临时测试库证明，未在真实 Demo 执行财务写入端到端**。不为验收重新填数。

本批无 schema、HTTP/Flutter、认证、主题或数据迁移，无 Git 暂存/提交。专用 PG/MySQL 容器已删除，其它项目容器未操作；前端 30550 与 API 30551 继续运行。回退仅替换本批源码和二进制，不覆盖数据库；任务前二进制保留在 `output/dev/ledger-server.before-liability-20261106`。

后续欠项：其它模块的旧 `Amount`/`Cents()` 逐步退役、超大聚合读模型、请求取消、流式导出及明确数据规模的性能验收。恢复代际、跨实例文件协调、真实部署数据库切换和桌面宿主不在本批内；通过两种数据库测试不等于已完成生产切库或全部运维验收。

以下是第一批历史记录；其限制以本批最终结果补充，不能把旧通过当作本次通过。

更新：2026-11-06。范围依据：本会话用户批准的“固化账务不变量 → 收紧金额与模块边界 → 性能验证 → 按部署需求决定数据库 → 可选桌面验证”。前两步的核心写入切片已实施并完成下列验证；不等同全后端模块迁移完成，也不代表覆盖率门禁全部通过。

## 范围与兼容

- 保留 Go、Gin、GORM、现有数据库、附件、草稿、配置和 HTTP/Flutter 格式。不新增 schema、恢复代际或认证规则，不安装 mygo。
- 先引入封装整数分的计算核心和明确错误，将公共余额写入接入；现有 `money.Amount` 作为兼容类型暂留，不能据此宣称全项目金额已摆脱浮点表示。
- 把共享财务事务/锁从业务文件和仓储实现中分离，所有调用仍共用同一 SQLite 锁，原幂等、条件版本、账户所有者和日志事务保持不变。
- 真实 Demo 不用于故障或溢出试验；使用已有临时数据库单元/集成测试。主环境验收只读，不 seed、不清理或重写用户数据。
- 不提交 Git，不覆盖已有 WIP。恢复本批实现时只撤回本批代码，不回滚数据库。

## 任务前态与证据

证据目录：`/Users/sky/.codex/visualizations/2026/11/06/backend-core-governance/`。`baseline.json` 与 `before/` 保存任务开始时343个源码/契约文件的哈希和字节；不包含配置密钥或真实数据库。`status-before.txt` 保存原有未提交工作。方案来源为本会话批准的下一步，无外部计划文件。

本轮开始时 `30550`、`30551` 均未监听。已有历史 UI 验收不能当作本次后端验收。基础测试、最终检查、独立复审和真实读取分别记录，不将缺少数据库 DSN 导致的 Skip 记为通过。

## 执行状态

| 项目 | 状态 | 验收 |
| --- | --- | --- |
| B01 账务不变量与兼容矩阵 | 完成本批 | 12项不变量、具体测试函数与剩余保证边界 |
| B02 整数计算核心与显式错误 | 完成本批 | 非法值/溢出拒绝；兼容正负大额旧编码，旧 Amount 仍待逐模块退役 |
| B03 公共财务写入边界 | 完成本批 | 所有者、最后1分、并发拒绝、业务原子性及原 key/revision 回归；非全部余额路径 |
| B04 工程检查和独立复审 | 有明确限制 | 最终全量测试、构建、vet、定向race及独立复审通过；仓储历史覆盖率门禁未通过，PG/MySQL未执行 |
| B05 主环境只读验收 | 通过 | 最终同一 `30550` / `30551` 首页、明细、账户、预算读取；原记录与配置保全 |
| 后续：全部模块迁移/恢复代际/大规模性能与桌面验证 | 未实施 | 按具体契约和需求分批推进，不以本批通过代替 |

## 账务不变量矩阵

函数名对应 `backend/internal/` 的真实测试；“有测试”不等于涵盖所有数据库或故障组合。

| ID | 不变量 | 测试证据 | 未包含的保证 |
| --- | --- | --- | --- |
| F01 | JSON 十进制数字、SQL 整数分；非法值不能成为有效零 | `money/money_test.go`：`TestAmountJSONPreservesDecimalNumberContract`、`TestAmountSQLValueAndScanUseIntegerCents`；新增 `invalid_test.go`、`minor_test.go` | 旧 Amount 全范围无损浮点往返；全部模块迁入 Minor |
| F02 | 交易、余额、日志、标签/模板计数原子提交 | `service/transaction_test.go`：`TestCreateTransactionRollsBackWhenTagUsageUpdateFails`；`template_test.go`：`TestApplyTemplateRollsBackWhenUsageUpdateFails` | 多实例文件和任务协调 |
| F03 | 编辑撤销旧效果再应用新效果，过期 revision 不写入 | `transaction_edit_test.go`：`TestTransactionEditRejectsOutdatedRequest`；`handler/transaction_edit_test.go`：`TestTransactionEditHTTPConcurrentWriters` | 恢复备份后旧版本必然失效 |
| F04 | 条件删除、批量删除失败整体回滚 | `transaction_delete_revision_test.go`：`TestTransactionDeleteRevisionBatchPreflightsBeforeAnyWrite`、`TestTransactionDeleteRevisionLostDeleteComparisonRollsBackReversal` | 全部业务组合的极值累计 |
| F05 | 转账按资产/负债各自方向处理，两侧净值效果守恒 | `transaction_test.go`：`TestTransfersBetweenAssetAndDebtAccountsUseRepaymentDirection`、`TestDeleteTransferRecordsDirectionalRollbackBalances` | 多数据库反向转账并发吞吐 |
| F06 | 原 key/payload 重试不重复，失败释放 claim，删除后不复活 | `transaction_idempotency_test.go`：`TestManualTransactionRequestRetry`、`TestManualTransactionConcurrentRetry`、`TestManualTransactionRetryDoesNotResurrectDeleted`；`transaction_edit_test.go`：`TestTransactionEditPreservesLegacyCreateReplay` | 无 key 的旧调用自动获得幂等保护 |
| F07 | 导入批次与交易共同提交，撤销不留下部分效果 | `transaction_import_test.go`：`TestTransactionImportPreviewCommitIdempotencyAndRollback`；`debt_review_regression_test.go`：`TestDebtMixedImportRollbackReversesAllocationsAndIsAtomic` | 任意大文件的峰值内存保证 |
| F08 | 本金、利息、现金付款与分配分别处理，不二次扣款 | `reminder_reliability_test.go`：`TestReminderUndoPreservesPrincipalAndSplitCompatibility`；`debt_test.go`：`TestDebtOrdinaryTransferCanBeAllocatedWithoutSecondDebit`、`TestDebtLogWriteFailureRollsBackPlansCashAndProjections` | 受管债务分项与 total_paid 全部迁入公共增量函数 |
| F09 | 消费贡献不同于现金流，额度版本不冻结实际消费，按本地自然月 | `payment_spending_integration_test.go`：`TestNewPaymentStatisticsBudgetAndReversalKeepCashSeparate`；`budget_test.go`：`TestBudgetListUsesLocalCalendarMonthBoundaries`；`budget_revision_test.go`：`TestBudgetRevisionAllowanceDoesNotFreezeActualUsage` | 超大金额聚合的完整边界 |
| F10 | 备份来自同一账务快照，附件捕获与写入协调 | `backup_snapshot_test.go`：`TestCreateBackupUsesOneSnapshotAcrossConcurrentLedgerWrites`、`TestCreateBackupWaitsForConcurrentUploadUntilSnapshotFinishes` | 多进程共享附件目录 |
| F11 | 恢复预检失败不替换数据，提交后附件待恢复不得重复换账 | `backup_codec_test.go`：`TestRestoreBackupRejectsPartialEnvelopeWithoutMutation`；`backup_restore_outcome_test.go`：`TestRestoreOperationPendingAttachmentRecoversWithoutReplayingLedger` | 真实断电演练、服务端恢复代际 |
| F12 | 附件编辑不改账，共享 revision，历史软删除引用阻止清理 | `transaction_test.go`：`TestUpdateAttachmentsChangesOnlyAttachmentMetadata`；`backup_attachment_lifecycle_test.go`：`TestSoftDeletedAttachmentSurvivesGCAndBackupRestore` | 所有 GC/恢复/上传竞争组合 |

## 本批模块边界

`money.Minor` 封装经过范围验证的 `int64` 分值，计算失败返回错误；零值有效，不允许包外直接构造越界值或使用裸算术运算。`money.Amount` 暂留为旧模型/DTO 兼容层，非法算术保持非法状态，SQL/JSON 边界拒绝；旧 `Cents()` 是待退役兼容接口，不能推广到新写入代码。

`finance` 仅依赖金额、数据模型与 GORM，拥有财务事务锁和条件余额增量，不依赖 handler/service/repository。范围条件与加法位于同一条 SQL，避免先校验后竞争写入。service/repository 适配共享同一个 SQLite mutex；禁止在财务事务内嵌套调用非重入入口。

`ApplyBalanceDelta` 不是完整记账入口：交易、日志、标签、幂等 claim 仍由外层应用事务协调，单语句原子不等于整个业务原子。

以下路径保留各自业务语义，本批未强行改写：受管债务 effect/CAS、提醒债务侧本金及累计已还、撤销还款、账户期初创建、全量备份恢复。期初和恢复不能通过重放普通记账再次计入余额。后续逐条接入 checked 金额时，须补各自回滚与兼容证据。

## 中间执行证据（最终结果见下节）

- `baseline-tests.log`：任务前 money、service、repository 通过。
- `red.log`：非法金额传播、非法 SQL 分值、余额越界等反例修复前失败；`display-red.log` 证明非法显示转换被当零。
- `green.log`：第一批定向反例修复后通过。新增 Minor 和业务组合用例按真实顺序标为实现后补的回归，不虚称先 RED。
- `full-test.jsonl`：第一轮全量2696个通过事件（含子测试），13个 PostgreSQL/MySQL 场景无 DSN 跳过；后补组合回归以最终结果为准。
- `core-race.log`：整数边界、适配并发、原幂等并发定向 race 检查通过。
- `vet.log`、`build.log`：静态检查和主开发二进制构建通过。模块实际工具链 `go1.26.10`，宿主默认 `go1.25.5`，未降低 module 版本。
- `performance.log`：既有索引/查询计划与列表、月汇总门禁通过。Apple M4 Pro 本轮约1.11ms/1.18ms，仅5次仓储 benchmark，不是 HTTP p95，也不据此宣称性能提升。
- 第一轮由原启动器启动同一 `30551`，`30550` 代理健康、schema16、无外键违规；最终实例、读取和保全结果见下节。

### 复审与限制

- 独立复审发现 P2：移除旧 Amount 的第二次归一化，会把内部 `35184372088832.125` 的编码从 `.14` 改成 `.13`，并导致余额与日志相差1分。`compatibility-red.log` 已复现正负编码和真实业务差异；兼容层恢复旧双步归一化，整数 Minor 自身不经过浮点。`compatibility-green.log` 通过，最终独立复审确认关闭。
- 实现后补充四项 `TestFinanceAtomicity*`：转账第二侧、编辑替换、批量删除后项、导入后行的迟发越界，检查事务内前序写入及完整回滚；原 key/payload 和持久化导入批次可重试。失败点为日志金额校验，不冒称余额 SQL 拒绝；独立余额 SQL 测试另覆盖最后1分、零增量、竞争写入和错误类型。
- `adapter-red.log` / `adapter-green.log`：roundMoney 保留非法状态，累计已还 SQL 参数使用 checked Valuer。累计已还结果的范围与受管债务计算尚未全量迁移。
- 覆盖率门禁 **未通过**：`coverage-final.log` 中后端总覆盖率74.5%超过66%，但 repository为72.5%，低于90%。任务前源码对照 `repository-coverage-before.log` 同为72.5%，故为已有欠项，不降低门槛、不当成本轮全部工程门禁通过。74.5%是兼容修复前样本，最终全量结果另记。

## 最终验证与下一批

- `full-test-final.jsonl` / `test-summary.json`：最终全量 Go 测试退出0，928个顶层测试通过；含子测试2707个通过事件、13个跳过事件（7个顶层跳过），无失败。跳过的是无 DSN 的 PostgreSQL/MySQL 集成场景，不能算跨数据库通过。
- `final.cover` 最终总覆盖率74.5%；仓储72.5%历史欠项仍在。未降低90%门槛，未以新增浅表测试凑覆盖率。
- `vet-final.log`、`build-final.log` 退出0；最终二进制已替换本任务启动的原 `30551` 实例，仍由 `scripts/dev-api.py` 启动，保留同一 Demo 路径和schema16。最后变更仅为“active”改“non-deleted”的注释澄清，不改变已构建行为。
- 独立复审最终 Spec PASS、Quality PASS（本批切片）。P2 兼容问题已关闭；复审者另跑最终定向 race、四项 atomicity、旧创建 hash，并抽样比较100009个合法有限输入的新旧归一化结果一致。该抽样不是全范围无损证明。
- `live-final.json`：首页、明细、账户、预算四页读取正常，无可见 alert 或横向溢出。已有5条明细、账户净值¥14,900.50、当前月预算¥4,000正常展示；没有真实财务写入。
- `preservation-final.json`：31个业务/配置表行数和内容哈希一致，附件/备份及配置文件一致，schema仍16、外键违规0；认证会话表和用户登录时间不纳入业务哈希。HEAD/index和非任务源码保全。
- `preferences-before.json` / `preferences-after.json`：走查前后主题、外观及工作区相关 localStorage 原字节一致。前后端继续运行；代理浏览器 TaskSpace159 已结束，用户页面未关闭。Ego提示可更新，本轮未升级。

下一批优先：受管债务、提醒本金/累计已还/撤销的 checked 计算边界及高额回滚；按真实分支补仓储覆盖率欠项；随后推进请求取消、流式导出和有明确数据规模的性能基线。恢复代际、认证策略、数据库部署目标、桌面宿主仍需各自具体方案，不混入本批。
