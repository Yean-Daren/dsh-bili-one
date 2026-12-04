# bili-one 设置面板重做 · 设计笔记（v0.3.0）

> 纪律：本面板不得手搓。四路参考全部过目后才动手（2026-12-02）。

## 参考来源（四路）
| 路 | 文件 | 行数 | 学到什么 |
|---|---|---|---|
| 1 被吸收插件 | E:/Workarea/dsh-bili-one reference material/dsh-bili-scroll/client.js | 1162 | data-bd-* 属性选择器系统；总开关→data-bd-sub 子项展开；badge 状态行；四 tab（日常/偏好/互动/高级）+sticky 保存栏；perDay onBlur 提交+钳制；select option/optgroup 必须钉 color-scheme（深色模式翻车案例）；**只用真实存在的 token**（用了不存在的变量→fallback 硬编码→浅色主题黑底黑字）；WatchTab 的 sessionStorage 存筛选（DSH 切视图会卸载重挂组件） |
| 2 本地同领域仓 | E:/Workarea/dsh-bili-one reference material/dsh-bili-subagent/client.js | 1244 | 头部=UI 规范教科书：__ModuleLoader__.load({id=package.name,factory})；进设置规范姿势 slots.inject('settings.section')——**别糊标题栏+全屏 overlay**（第一版翻车）；使用者要求的形状（总开关展开子项/数字自填/账号绑定页内/危险项默认关）；asJson 必查 res.ok+401/403 中文说明 |
| 3 本地同领域仓 | E:/Workarea/dsh-bili-one reference material/HaireXe-dsh-bili-whale/lib/client.js | 830 | **宿主对齐风格**（v1→v2 翻车史：两套界面一个配置=看着像两个插件）：.blw 行式（label+hint 左、控件右、border-l2 分隔线、16px 标题、max-760）；**FIELDS 唯一真相数据驱动**；**整份配置提交**（load 后改键，未显示字段不抹）；对比度翻车案例（按钮写死 #fff→深色主题白底白字→用 label-primary-foreground token） |
| 4 本地同领域仓 | E:/Workarea/dsh-bili-one reference material/dsh-bili-humanism | 0 client | 无 UI 面（lib/service 模式）——无参考价值，如实记录 |
| 宿主原生 | dsh-web-app lib/client.js | 未找到实物 | 以 whale 为宿主对齐代理（其头部注释明确写了对齐宿主的翻车史） |

## 设计决策（三路综合）
1. **布局骨架** = whale 的 .blw 行式（宿主对齐）：border-l2 分隔线行、label+hint 左、控件右、标题 16px、容器 max-760px。
2. **交互模式** = scroll：总开关→子项展开；badge 状态行；改动即 patch（onBlur 提交+钳制）；msg good/warn 反馈条。
3. **token 集** = whale 集（全部真实存在）：--dsw-alias-label-primary/secondary/tertiary、--dsw-alias-border-l2、--dsw-alias-brand-primary、--dsw-alias-label-primary-foreground、--dsw-alias-state-error-primary。禁止自造变量；禁止写死颜色（对比度翻车案例）。
4. **数据驱动** = whale：FIELDS 数组唯一真相，加字段只改数组。
5. **时段表格（主人点名）**：scroll 只有固定 noon/night 两行 → 升级为**可增删行编辑**（label/start/end 每行+删除按钮+「添加时段」按钮），谷时段默认 noon/night 与 lib/state.mjs WINDOWS 对齐。
6. **账号区**：凭证状态 badge + 说明（不在面板放扫码——bili-one 凭证来自 bili-one 自己的 check 流程，照 subagent「账号绑定在设置页」原则给状态与刷新入口）。
7. **危险项默认关**：自动评论/发弹幕类（如有）默认关——subagent 纪律。

## 已知翻车案例清单（必须规避）
- 标题栏按钮+全屏 overlay（subagent v1）✗
- 两套界面一个配置（whale v1）✗ → 整份配置提交
- select 弹出菜单深色模式白底白字（scroll 2026-10-23）✗ → color-scheme+option 钉色
- 按钮写死 #fff 深色主题白底白字（whale 2026-10-25）✗ → label-primary-foreground
- 用不存在的 token 变量（scroll 2026-10-21）✗ → 只用实证存在的变量
- 读不到配置只显示"读设置中…"（scroll 2026-10-19）✗ → 失败计数把话说清楚
- res.ok 不检查把 500 当成功（subagent 2026-10-16）✗ → asJson
- DSH 切视图卸载重挂丢状态（scroll 2026-11-04）✓ → sessionStorage

## v0.4.0 三区扩展（2026-12-03）
新增四处注入，姿势全部生态实证（ref-repos 现场抽的源码）：
- `sidebar.panellist` + `main` 成对（id="bili-one" 同名）——dsh-bili-pond/client.js:2863-2870，宿主机制注释原文：「Global panel icons. Each list id addresses the matching main panel」；图标 id 与 main key 同 ID，点图标切整页面板（与插件/市场平级，不糊 overlay）。
- `sidebar.footer.action`——dsh-bilibili-radio/client.js:2846 + dsh-launcher/client.js:2893；radio 用 `ctx.layout.selectPanel(PANEL)` 让底栏 chip 直达面板（radio:2846-2853），本版 boOpenPanel() 同款 + try/catch。
- `conversation.session.header.actions`——dsh-agent-teams/lib/client.js:4581（order 50 + 组件第二参）。
- 新增 `inject = ["slots", "layout"]`（radio:2827 声明 layout 才有 ctx.layout）。
- 三处共用 `useBiliStatus()` hook（GET /status 60s 轮询，失败显示 err 不装死）；状态点四色：绿=运行中/黄=已停用/灰=未登录/灰点=加载中。
- CSS 增补 .bo-page/.bo-status/.bo-dot/.bo-chip 系列，token 仍只用实证变量。
- 教训：cost-meter/lib/client.js 与 client.footer-chip.js 是 minified 单行（footer-chip 走 DOM 挂载流派，`[data-slot-id*="sidebar.footer.action"]` 查找插入），不作 slots 参考源。

## v0.4.1 视觉规格对照升级（2026-12-03，主人质询「是否照抄素材」后的补课）

诚实账目：v0.4.0 组件体是参照自家 useBiliStatus 模式现场写的（姿势搬、组件写）；本轮起视觉规格逐条对照素材实证值。

| 规格项 | 素材实证来源 | 采用值 |
|---|---|---|
| 卡片 border/radius/bg | dsh-sidebar-account client.js:284（.dsa-card 内联兜底注释） | .5px solid var(--dsw-alias-border-l1) / 10px / var(--dsw-alias-bg-layer-1) |
| 内联 style 兜底 | sidebar-account :276,283-284（「class 的 width:100% 有被挤成内容宽的风险」） | chip 全关键样式内联重写一遍 |
| 加载前不渲染 | sidebar-account :233 loaded!==true return null | st===null → return null |
| hover/transition | DeepSeek-Balance-Whale-Widget whale-widget.js:653/658（.15s ease，hover 背景深化） | transition border-color/background .15s ease；hover 边框 l2 + 字色 primary |
| 徽章 | whale-widget.js:690（10px/600/padding 1-5px/radius 6px） | .bo-lv 10px/600/0 5px/6px |
| 头像阴影 | dsh-whale-musume lib/client.js:91（boxShadow 0 1px 3px rgb(0 0 0/25%)） | .bo-avatar 同值 |
| footer order 语义 | sidebar-account :314（order 110 = 更新行100 下面、账号行上面） | bili-one chip 114（账号行上方） |
| 无障碍 | sidebar-account :223,246-250 | aria-label + aria-hidden（svg 已有） |

未采纳（记档）：i18n locale.register（bili-one 无 locale 依赖，与面板现状一致维持写死中文）；useSyncExternalStore 外部 store 模式（现 hook 模式 + st===null 不渲染已覆盖防闪跳，待并发问题出现再升）。

## v0.5 规范对照自查（2026-12-03，audit-ui-refs 四仓共性规范 13 条 vs bili-one 现状）

达标 8：res.ok+401/403 人话(client.js:108-110)｜interval 全清(236-261)｜tab aria-selected(414)｜chip aria-label(691)｜effect cleanup(537/601/666)｜类前缀 bo- 防撞｜--dsw-alias-* 带 fallback｜null-guard(v0.4.1)
缺口 4：①credentials:'same-origin' 未显式（默认值相同，防御性对齐）；②:focus-visible 仅 bo-tab 一处，chip/按钮缺；③版本化注释（vNNN+缘由+issue 号，whale-widget 纪律）未成体系；④BOOT_FLAG 一次性闸门（ModuleLoader 单次物化已兜底，低优先）。

## v0.5.0 结构维护（2026-12-03，三路审计合并落地）
- A1 package.json：version 0.2.0→0.4.1（版本漂移归一，对齐 client.js 注释锚）；files[] 补 "box"（audit-bili-one 高①——index.js:69 import './box/registry.mjs'，缺了 npm 打包断）。
- A2 删 4 死模块 287 行：lib/budget.mjs、lib/token-gate.mjs、lib/uvfetch.mjs、lib/platform-runtime.mjs（静态+动态 import 双复核零引用；lib/ 26→22 模块）。humanity/journal 里的 "budget" 是局部变量名，无关。
- A3 UA 单点化：lib/bili.mjs:29、lib/debrief.mjs:29、lib/login.mjs:29 改 `import { UA } from './wbi.mjs'`（唯一来源 lib/wbi.mjs:29）。
- B UI/aria：BiliHeaderChip 补 aria-label（对齐 FooterChip）；Switch input 补 role="switch"+aria-checked；bo-tabs 补 role="tablist"；BiliIcon svg 补 aria-hidden；WatchTab 裸 fetch 改走 api()（res.ok/401/403 人话收口）；api() 补 credentials:"same-origin"；.bo-chip/.bo-tab 补 :focus-visible（对齐 :48 bo-input 模式），顺手合并重复的 .bo-chip:hover 两条为一条。
- C 定时器复核（只查不改，全合格）：index.js:1765/1769 tick+boot 均 .catch；client.js:238-255 poll 回调 try/catch 全覆盖；:592-597 与 :657-661 两处轮询 tick try/catch+降级。pond 式未捕获缺口 = 0。
- D 卫生：test/ 删 4 目录（.tmp/.tmp-hm/.tmp-hm2/.tmp-hm3）+3 log（.deep/.probe/.search）；lib/config.mjs.bak-qwen-ui1、lib/state.mjs.bak-qwen-ui1 归档 .bak/20261203/。probe-*/smoke/install 脚本保留（测试资产）。
- 校验：node --check 六文件全过（index.js 2063 行 / client.js 765 行 / lib 四改动件）。
- 不做（记档）：单文件拆分（index 2063 行）、样式双源消除、构建管线——天花板模式，需要时再上。

## v0.6 — 侧栏双形态修复（规格基准：dsh-bilibili-radio，2026-12-03）

主人裁决：sidebar-account / Balance-Whale-Widget 为非 bili 系插件，无权吸收（规格基准一律改 radio）。据此复核侧栏两槽，命中两处实证缺口并修复（client.js 788 行，node --check 过）：

| # | 缺口 | radio 实物锚 | 修复 |
|---|------|-------------|------|
| 1 | panellist 图标不接 owner.size，svg 无 width/height（纯靠 .bo-icon CSS 16px 兜底） | dsh-bilibili-radio/client.js:2837 `(owner)=>MiniGlyph({size:owner?.size||16})` | client.js:765 `(owner)=>h(BiliIcon,{size:(owner&&owner.size)||16})`；BiliIcon(:617) 接 props.size，width/height 写进 svg 属性；.bo-icon CSS 只留 display:block |
| 2 | footer 槽无窄轨形态，侧栏折叠时 26px chip 溢出 | :2846 `MiniPlayer({wide:!!owner?.wide})` 双形态 | client.js:775 `(owner)=>h(BiliFooterChip,{wide:!!(owner&&owner.wide)})`；BiliFooterChip(:670) wide=false 渲染 28px rail 态（24px 头像/首字母+8px 状态角标+描边），wide=true 渲染原全 chip；st===null 两态均 return null |

未采纳：panellist order 6 → radio 的 80（各插件错开排序是合理设计，不追齐）。

## v0.4.2 设置面板缝合验收（2026-12-04 浏览器实测）

主人方法论（m03955）落地验证：设置项先缝合所有参考插件设置项 → 删重复 → 与后端 DEFAULTS 48 字段一一对应。

**设置页分区（settings.section order7）实测全绿**：
- 入口：账号菜单 → 设置（Ctrl+Alt+,）→ 导航「刷B站」分区出现（位于计划模式与图片之间）
- 标题「刷B站 · 一条鱼」+ 两行介绍 + 状态徽章行（已登录/已刷 0/5 轮/调度在跑/写闸门 日0/- 时0/-）
- 日常 Tab：到谷时自动刷开关 + 谷时段卡片组（时段名+跨零点时间输入+开/删+添加时段，对应 windows 数组）
- 账号 Tab：扫码登录 + 贴 cookie 四键（SESSDATA/bili_jct/buvid3/DedeUserID = cred.mjs CRED_REQUIRED）
- 运行 Tab：派一轮 + 方向输入（留空=子代理自挑）+ 四段验收引导（搜到→读字幕→抽分镜→写手账）
- 保存回路：POST /api/bili-one/config 改 reportLevel=brief → ok:true 全量回写 → 改回 full → ok:true，双向通

**底模出处**：面板结构=whale FIELDS 声明式字段表；保存通道=scroll patch（乐观更新+整棵回写）；脏检查=watch dirtyRef；
主面板=薄壳（scroll 模式：状态+指引+WatchTab）；侧栏图标/footer 账号卡=radio 双形态（v0.6）。

**教训链**：`.bo-group-t`/「保存设置」是我在验证时写错的类名与文案（实际 `.bo-group`/「保存」）——
「旧 bundle 未生效」误判 30 分钟，真相是磁盘文件本来就是新版且渲染正常。
以后浏览器验证先 grep 磁盘文件拿真实类名，再写选择器。

## v0.4.6 账号卡排布规整整改（2026-12-04 晚，主人点名「排布不符合标准、整体 harness 中不规整」）

**规格基准**：dsh-sidebar-account client.js:53-88（.dsa-wrap/.dsa-card/.dsa-main/.dsa-rail 全套裸 CSS）+ :276（dsa-wrap 内联 width:100%）。宿主侧栏底部既有卡片（余额行/账号行）就是这套观感——「符合整体 harness」以此为唯一标准。

**bo-chip 偏差清单（整改前→后）**：
| 维度 | dsa-card 标准 | bo-chip 旧 | 判定 |
|---|---|---|---|
| 外层包裹 | .dsa-wrap width:100% display:block | 无 | 补 .bo-wrap |
| 宽度 | width:100% + min-width:0 | inline-flex 内容宽 | **不规整主因**——footer 槽全是占满卡片，唯它内容宽 |
| margin | 0 2px 6px | 无 | 补（与相邻卡片同间距） |
| padding | 6px 8px（无定高） | height:26px + padding 0 8px | 改（密度对齐） |
| radius | var(--dsw-radius-md, 8px) | 硬编码 10px | 改用宿主变量 |
| 字号/行高 | 12px / 16px | 12.5px | 改 |
| 字色 | label-primary | label-secondary | 改 |
| 布局 | space-between（左信息 flex:1 + 右动作） | 全靠左 gap:8 | 改：bo-main(flex:1 min-width:0) + bo-dot 靠右 |
| rail | min-width:32px height:32px padding 0 6px radius-md transparent | 28×28 bg:none | 改（触达面对齐） |
| hover | var(--dsw-alias-interactive-bg-hover) | rgba(127,127,127,.1) 硬编码 | 改用宿主交互变量（带 fallback） |
| focus-visible | var(--dsw-focus-ring-*) | :62 旧 2px 固定色 | :94 新增变量版 |
| 内联兜底 | :283-284 关键属性 style 再写一遍 | 有但值是旧规格 | 同步更新（width:100%/space-between/6px 8px/radius var/12px） |

**连带修正**：BiliHeaderChip（会话头 header.actions 槽）改用 .bo-btn 内容宽按钮——bo-chip 现为 width:100% 侧栏卡片专用，会话头里会撑满整行造成新的不规整（footer/header 两槽语义分离）。

**未动**：bo-avatar 20px 圆头像（dsa-card 无头像概念，取 bili-one 自有规格+阴影）；rail 内 24px 头像+8px 角标（radio MiniGlyph 双形态语义）。

**验收**：node --check 过（client.js 994 行）；已部署宿主；浏览器视觉验收待主人回来（GUI 登录态空档期不可得）。

## v0.4.7 · 恢复与工作区下拉（2026-12-04 21:30）

**事故与恢复**：live+宿主 index.js 双侧二次清零（python heredoc 经 bash 传中文注释+反斜杠必坏——GBK 乱码+转义折叠；教训固化为纪律：修改脚本一律 write 工具落盘 .py 再执行）。恢复源 `.bak/20261203-deploy/index.js`（94,393B）→ 七刀重放（每刀带底模锚）：logRotate（scroll index.js:2604 rotateLogIfBig）/coverFor（:2582-2602）//history 九字段+cursor/POST /cookie 验真先验后存（contract#1+scroll :3313）/session-scope+/workspaces（:3010-3041 实码）/路由表持久化 globalThis.__biliOneRoutes（contract#3+watch :2985-2993）//cover 直写字节（:3129-3136）。终态 index.js 2144 行 CHECK_OK+整链 import OK+部署宿主 diff 空。

**工作区下拉刀（datalist）**：设置页「看过的视频」限定工作区格 input 加 `list:"bo-ws-list"`+datalist 选项来自 GET /workspaces 懒加载（底模 bili-scroll client.js:369 jget('/workspaces') + index.js:3030-3041 返回 {ok,workspaces:[{id,path,title}],current}）；手填路径仍可用（datalist 只建议不强制，语义与 scroll 一致）。client.js 1002 行 CHECK_OK+部署宿主 DEPLOYED_MATCH。

**git 防再丢**：项目仓 git init（.gitignore 排 node_modules/.bak/*.log）+首次提交 c6c7f00（v0.4.7 全量）——此前项目目录无版本控制是两次清零事故损失放大的直接原因。

**待主人验收清单**：①重启宿主→GUI 登录→侧栏账号卡（v0.4.6 规格：width:100% 卡片/rail 32px 双形态）②设置页工作区格下拉（选宿主工作区）→WatchTab 卡片网格出现 ③「刷B站」图标/主面板 9 分区 22 格 ④/footer 账号卡与相邻插件卡（cost-meter 等）对齐观感。

## v0.4.8 · 工作区闭环补刀判定（2026-12-04 21:45，goal round 2）

**NATIVE_FIRST_KEYS 适用性 → 不适用（无需搬）**：scroll :413-418 的坑是「volatile 键面板无入口，原生设置页改值后插件 touched 判据让旧值赢」。bili-one 架构已规避——lib/config.mjs:259 loadConfig=`{...snapshot, ...settings.get()}`（settings 真源每次直读，:9-10 注释「framework settings 是唯一真源；config.json 只是快照缓存」）+workspace 已有自绘面板入口（datalist 刀）。原生改值→settings.get() 返回新值→无旧值赢问题。

**dutyCwd（scroll :1712-1720）→ 降级不搬（待主人拍板）**：scroll 值班轮=插件自己 spawn 子进程，cwd 可自由指定（:1838-1839 传给 spawn），会话归工作区桶。bili-one 刷站走宿主子代理会话（index.js:1582 runSubagent→宿主 cross_session_spawn），宿主权限模型对 cwd 有约束（调用者非最高档时必须是其子目录），插件家路径大概率传不进；硬搬有炸点。降级理由：①会话归桶是体验优化非功能缺失 ②改造需动会话模型=大刀。若主人认为侧栏「未分组」碍眼，方案=子代理 prompt 里自带「用完即弃」声明或宿主侧 spawn 能力放开后重评。

**本轮复核**：git 仓 83 文件 tracked/status 干净；宿主全目录 diff SAME（index.js/client.js/package.json/cordis.patch.yml/icon.svg/box//lib//locale//scripts//tools//vendor/）；curl 复测四端点全 unauthorized（宿主重启后 3082 API 需 GUI 登录态，空档期不可得，复测仍挂起待主人）。

## v0.4.10 · footer chip 路径重复修复（主人裁决 2026-12-04 22:35）
- 裁决：主人截图指出左下角「● 刷B站 ●」与侧栏中部「刷B站」入口路径重复。
- 根因（诚实账目）：**不是素材里的**。旧 BiliFooterChip wide 态 `m ? [头像,名,Lv] : [dot,"刷B站"]` fallback 是自创劣化分支——/me 404 → meRes.loggedIn false → m=null → 账号卡退化成「刷B站」入口按钮。radio MiniPlayer / sidebar-account 均无此退化形态（sidebar-account 数据断只显示「未登录」文案，不变身入口）。
- 修复：`if (st === null || !m) return null;`（无账号数据=整卡不渲染，对齐 sidebar-account 未登录纪律）+ 补回 `const dot = boDot(st)` 声明（防 rail-dot/dotEl ReferenceError）+ 三元死分支清为直接数组。
- 校验：node --check OK（1005 行）；diff 双侧 SYNC；commit e844e0b。
- 关联后端两刀（/history q?.get 修复 URLSearchParams；/me 端点重建 nav 顶层字段+5min meCache）——需宿主重启生效，重启后 /me 恢复 → 账号卡恢复显示「叶谙大人 Lv6」。
- 教训：fallback 分支不得把「账号卡」变成「入口按钮」——同一信息两个入口=路径重复；数据缺失时按底模纪律 null-render，不降级成新交互。
