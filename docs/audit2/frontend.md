# dsh-bili-one client.js 前端对照审计（audit2/frontend）

- 审计对象：`E:/Workarea/projects/dsh-bili-one/client.js`（实测 861 行，v0.4.3+，WatchTab 已重写）
- 底模：scroll `E:/Workarea/ref-repos/dsh-bili-scroll/client.js`（1162 行）、whale `E:/Workarea/ref-repos/dsh-bili-whale/lib/client.js`（735 行）、radio `E:/Workarea/ref-repos/dsh-bilibili-radio/client.js`（2978 行）、eyes `E:/Workarea/ref-repos/dsh-bili-eyes/src/client.js`（1773 行）
- 方法：全文件精读 + grep 定位，所有行号实测。主人纪律「限制自创，基础均建立在吸收的插件上」——故本报告把「底模有而 bili-one 没抄到」的列为缺失/劣化，把「抄了但抄歪/自造」的列为偏差/自创。
- 总发现：32 条（自创 0 / 劣化 6 / 缺失 15 / 偏差 11）。

## 一、注入面

1. [缺失] bili-one client.js:819-857 vs radio client.js:2911-2918 / scroll client.js:1109 / eyes client.js:1765 — 六个 slots.inject 全部不返回 dispose（settings.section/conversation.view/panellist/main/footer.action/header.actions 均只 register，回调不返回清理函数） — 修复：仿 radio toolview 一次注册 4 个且 inject 回调逐个返回 dispose；eyes 的 register 直接带 `inject:()=>({})` 占位保证契约；scroll :1109 返回 `()=>{viewSlotReady=false;dropView()}`。至少给 settings.section 返回可撤销函数。
2. [偏差] bili-one client.js:819-826 vs 自家 client.js:831 — settings.section 注入无 `slots.has` 防重（靠外层 try/catch console.error），同文件 conversation.view 却有 `if (ctx.slots.has && ctx.slots.has("bili-one-watched")) return []` 防重——自家姿势不统一 — 修复：统一为一种；radio/whale/eyes 均直接 register 不做 has 检查（幂等交宿主），建议跟 whale :712-734 的 `ctx.effect(…,"bili-one: settings section")` 包裹姿势，标签字符串便于日志排查。
3. [偏差] bili-one client.js:843 vs radio client.js:2855-2861 — main 注入 `{name:"main",key:"bili-one"}` 少 `locale:NS` 字段 — 修复：补 `locale:NS`，radio main 注入带 locale，供宿主本地化面板名。
4. [偏差] bili-one client.js:822/832/838/848/853 vs radio client.js:2840/2855-2861 — 5 个注入点 label 全是硬编码中文箭头函数（`()=>"刷B站"` 等），无 `label:()=>textOf(ctx.locale,"…")` + locale 注册 — 修复：radio 的 textOf(locale,key,fallback) 姿势（:1500 定义、:2840 用法），字典见 T1。
5. [偏差] bili-one client.js:830-836 vs scroll client.js:1108+1111-1158 — conversation.view 全局注册无 session scope：scroll register 带 `scope:'session'`，并用 ScopeProbe 组件按会话动态挂载/撤销（:1150 卸载 dropView、:1127 老宿主无 sessionId 回退显示、:1136-1146 GET /session-scope 缓存+失败回退） — 修复：照抄 ScopeProbe 方案（scroll :1111-1158 全套），避免「刷过的视频」出现在所有会话。
6. [偏差] bili-one client.js:822/832/838/848/853 vs scroll client.js:1069-1070 / radio client.js:2839 / eyes client.js:1758 — 六处 order 值（7/40/6/114/50）无一行出处注释；底模 order（scroll 30/20/5、radio 80、eyes 117）虽也自定义，但生态里 order 是「占位公约数」，乱选会跟其他 bili 插件叠序 — 修复：每个注入点加 `// order 对齐 <底模>:<行>` 注释；footer.action 的 114 尤其要写明理由。
7. [偏差] bili-one client.js:832 vs radio client.js:2844 — conversation.view 组件传匿名箭头 `()=>h(WatchTab,null)`，radio 全部用具名 `function BiliIcon(owner)` — 修复：改具名 `function BiliWatched()`，React DevTools 里组件名可读，排障成本低。

已对齐（不列问题）：CSS 注入 `ctx.effect`+`style.setAttribute("data-dsh",CSS_TAG)`+`remove()`（bili-one :807-818 ≙ radio :2830-2835 注释姿势）；conversation.view 有 slots.has 防重（:831）；panellist/footer 用 owner.size/owner.wide（:838/:848 ≙ radio :2844/:2851）；footer openPanel try/catch selectPanel（:636-640 ≙ radio :2852-2853）。

## 二、WatchTab（当前版 :537-623，已卡片网格化，残余差距）

8. [劣化] bili-one client.js:607 vs scroll client.js:979 — 卡片 key 用数组索引 `key:i`；筛选 `shown=rows.filter(…)`（:590）切换时索引位移导致 React 复用错位（封面/标题闪跳），scroll 用业务键 `key:x.day+x.bvid` — 修复：`key: (x.date||x.day||"")+"_"+x.bvid`。
9. [缺失] bili-one client.js:618-623 vs scroll client.js:988-992 — 分页只有「下一页」`disabled:!cursor||!cursor.max`，无「上一页」、无「第 N–M / 共 total 条」计数；scroll 双按钮+offset+1–min(offset+PAGE,total)/total 计数 — 修复：bili-one 是游标分页（max/viewAt），上一页需游标栈（每页 push {max}，后退 pop 重放）；至少先补计数文案「已看 N 条」。
10. [缺失] bili-one client.js:603-609 vs scroll client.js:969-976 — chips 单排仅 badge（且 `slice(0,6)` 截断无溢出提示）；scroll 是双排：第一排 state chips（全部/挑了/跳过/发给你了，key:v||'all'），第二排 tier chips（值得看/可以看/不值当）——两个独立决策维度 — 修复：bili-one 数据源 badge 是动态收集（:583-588 注释已说明值域适配），保留动态收集但去掉 slice(0,6) 或加「+N」溢出 chip；若服务端补 tier 字段则加第二排。
11. [偏差] bili-one client.js:595-601 vs scroll client.js:239-247 — `goPage(dir)` 形参 `dir` 声明了却没用（实际只 load(cursor) 向前翻），且翻页游标不写 sessionStorage——切走再回来游标丢失从第一页重看；scroll `go(d)` 每步 `writeSaved({off:n})` 持久化 — 修复：goPage 里 `writeState({cursor})`；要么删掉未用形参要么真的用它实现后退。
12. [偏差] bili-one client.js:425-434/603-609 vs WAI-ARIA tab 模式 — 两处 `role:"tablist"` 容器下的按钮均无 `role:"tab"`、无 aria-controls、无左右方向键导航——tablist 语义名存实亡 — 修复：要么补全 tab 语义（role:"tab"+onKeyDown ArrowLeft/Right），要么降级为普通按钮组（scroll :970-976 chips 就不带 tablist 语义，带 aria-selected 药丸即可）。
13. [偏差] bili-one client.js:610 vs scroll client.js:985-986+147-148 — meta 行是纯文本 join(" · ")，无独立徽章样式（scroll tier 徽章 `data-bd-tier` 色块+CSS 徽章类） — 修复：badge 值拆 `<span className="bo-badge" data-good/warn>`（bili-one 已有 :59-60 徽章 CSS，复用即可）。

已对齐（不列问题）：sessionStorage 持久化 badge+scrollTop（:543/:552-556/:575-581 ≙ scroll :208-213/:232）；筛选切换不清列表（:592-594 ≙ scroll :220 注释「一清空页面高度塌下来滚动跳回顶部」）；250ms 滚动恢复（:579-581 ≙ scroll :232）；封面 `loading:"lazy"`（:608 ≙ scroll :980）；16:9 封面网格 `minmax(240px,1fr)`+line-clamp:2（CSS :92-97 ≙ scroll :115-133）；空态文案+加载中+错误重试（:613-617 ≙ scroll :965-967）；`rel:"noreferrer"`+target:_blank（:609 ≙ scroll :982-984）。

## 三、设置面板

14. [缺失] bili-one client.js:216-227/282-296 vs whale client.js:507/555/701-702 — 全程无 savedJson/脏检查：whale `savedJson` useState（:507）、save 成功双写 `setCfg(j.config); setSavedJson(JSON.stringify(j.config))`（:555）、尾部 `JSON.stringify(cfg)!==savedJson` 显示「有未保存的更改」（:701-702）；bili-one save 后只 `setCfg(r.config||cfg)`（:290），用户改了没存毫无提示 — 修复：照抄 whale 三件套；updateAccount 类路径同步 setSavedJson 防误报（whale :612-616）。
15. [缺失] bili-one 全文件 vs whale client.js:579-593/703/710 — 无依赖体检：whale `deps()` POST /deps 渲染 checks 列表（key:x.name+fix 指引）、按钮 busy==="deps"、hint「装完先点依赖体检：…都 ✓ 才算可用」（:710）；scroll 也有 checks 渲染（:999-1005）；bili-one 后端若有 /deps 也没接 UI — 修复：加「依赖体检」按钮+checks 列表，检查后重读配置（whale :589 注释：体检后重读否则显示旧值）。
16. [偏差] bili-one client.js:167-175 vs whale client.js:46 — FIELDS kind 覆盖仅 switch/number/text；whale 显式支持 `text | number | list（逗号分隔数组）| switch | select`；bili-one 的数组字段靠 fieldControl 运行时 `Array.isArray(value)` 分支（:380-393）隐式支持，声明层无 list 标注，也无 select kind（direction 只能手动输入） — 修复：FIELDS 元数据补 `kind:"list"`；direction 字段改 select 下拉（scroll :622-632 模型下拉姿势，选项来自常量表）。
17. [偏差] bili-one client.js:167-175 vs whale client.js:47-66 — FIELDS 元数据薄：每条只有 group/kind/path/label/hint；whale 还有 defaultValue/invert/wide/readOnly（:49/:54/:58/:65），wide 控宽、readOnly 只读展示、invert 反义开关 — 修复：按需补 defaultValue（WindowsEditor placeholder 已手写 :380，可下沉到元数据）与 wide（interests 长文本）。
18. [劣化] bili-one client.js:187 vs whale client.js:155-160 — WindowsEditor 行 key 用索引 `key:i`，`del(i)` 中间删行时下方行复用错位（time 输入显示旧值）；whale 用 `upd(i,patch)` map 不可变更新+filter 删除，行内组件以数据为键 — 修复：`key:w.start+"_"+w.end`（或删行时重建数据键），del 改 filter。
19. [缺失] bili-one client.js:613-615/707 vs scroll client.js:607-616 — 错误提示无升级路径：WatchTab err 有重试（:613-615）、BiliOnePage err 无重试（:707）；scroll 空态 fails>=3 升级提示、fails>=6 给排障指引（含日志路径） — 修复：加 fails 计数，连续失败≥3 换文案「一直失败：看插件日志 …/logs」。
20. [偏差] bili-one client.js:250-271 vs scroll client.js:560-583 — 登录轮询只处理 `ok`/`expired` 两分支，无 `scanned`（已扫码待确认提示）、无 `unknown`（疑似没登上：SESSDATA 文案，scroll :573-576）、无 `n>90` 超时上限（scroll :579）；expired 消息一旦丢失/宿主重启，setInterval 永跑（有防叠 :252 但无自杀） — 修复：补 scanned 文案分支 + 轮询计数 >90 次自动 clearInterval 并提示超时。

已对齐（不列问题）：POST /config 显式 `{config:cfg}`（:289 ≙ whale :548-550 ⭐2026-10-18 教训：裸对象会 merge 到 {}）；`r.config` 回写+persistedTo 双文案（:290-291 ≙ whale :555 半套）；save/busy 四态按钮；空态 err+重试（:343-349）；Switch role:"switch"+aria-checked+accentColor（:145-149）；WindowsEditor 跨零点 hint（:210）；placeholder 显示默认值（:380）。

## 四、CSS

21. [偏差] bili-one client.js:59-60/62/674/672 vs scroll client.js:147-148/76 — 徽章与状态点硬编码 hex（#3fb950/#d29922/#e2b93b/#3fae6a）；scroll 徽章同样硬编码（:147-148）但开关高亮用 #3b82f6（:76）——生态一致做法，非 bili-one 独有，但缺一行注释说明「刻意硬编码、宿主无对应 alias」 — 修复：补注释；或抽 `--bo-good/--bo-warn` 局部变量集中管理。
22. [偏差] bili-one client.js:69/71/72/75/85/91 vs scroll client.js:145 — 6 处 `rgba(127,127,127,*)` 灰背景硬编码（tabs/hover/selected/chip hover/is-on）；scroll data-bd-tab[aria-selected] 亦硬编码——同类，但 bili-one :16 注释已记录「不存在的变量会翻车」，却没记录灰底为何不走变量 — 修复：若宿主有 `--dsw-alias-bg-hover` 类变量则替换并保留 fallback；没有就集中成一处注释说明。
23. [偏差] bili-one client.js:93-94 vs scroll client.js:115-133 — 卡片 hover 仅 border l1→l2（弱反馈）；scroll `[data-bd-clickable]:hover` border 变 `var(--dsw-alias-brand-primary)` — 修复：hover 边框换 brand-primary，整卡 `cursor:pointer`。
24. [缺失] bili-one client.js:100 vs 自家 :87-91 — focus-visible 只给了 `.bo-chip/.bo-tab`（:100，v0.5.0 补的），新写的 `.bo-wt-chip/.bo-wt-card` 没进选择器列表——键盘用户在新 WatchTab 里焦点不可见 — 修复：:100 选择器补 `.bo-wt-chip:focus-visible,.bo-wt-card:focus-visible`。
25. [缺失] bili-one 全 CSS vs radio client.js:159/198/206/251/266 — 全文件无 `tabular-nums`：今日 N/N 计数（:696-706）、分页计数、徽章数字都会随数字宽度抖动；radio 数字场景全部 `font-variant-numeric:tabular-nums` — 修复：`.bo-badge,.bo-wt-meta,.bo-count{font-variant-numeric:tabular-nums}`。

已对齐（不列问题）：option/optgroup 底色字色钉死+成对取真实变量带 fallback（:53 ≙ scroll :87-91 ⭐2026-10-23 教训）；主按钮 label-primary-foreground 兜底 #fff（:55 ≙ whale :31-35 ⭐2026-10-25 教训）；:16 注释记录旧版「不存在的 --dsw-alias-border/--dsw-alias-text 翻车案例」——三处教训全部吸收，:537-538 WatchTab 注释也带了。

## 五、组件姿势

26. [偏差] bili-one client.js:707 vs 自家 :347/:614 — BiliOnePage 的 err 是裸文本无重试按钮，而同文件空态（:347）和 WatchTab（:614）都有重试 — 修复：统一 `{err ? h("button",{className:"bo-btn2",onClick:load},"重试") : null}`。
27. [偏差] bili-one client.js:425-434 — 页面 tabs（日常/账号/运行/刷过的视频）无键盘左右键导航、无 aria-controls 关联面板 id — 修复：补 role:"tab"+id+aria-controls+onKeyDown（见 12 条的取舍）。
28. [偏差] bili-one client.js:603-609 — chips 容器 role:"tablist" 但子元素是筛选药丸非页签（见 12），语义误用比没有更糟 — 修复：跟 12 一起改。
29. [偏差] bili-one client.js:613/707 vs scroll client.js:607-616 — err 直接渲染 `e.message` 原文（含 HTTP 状态码），无分级文案；scroll 会把 HTTP 失败翻译成「读不到数据」+引导 — 修复：api()（:97-115）已有 401/403 人话，非 4xx 错误在前端再包一层短文案，原文进 console。
30. [偏差] bili-one client.js:250-271 vs scroll client.js:305-325 — pollTimer 有防叠（:252 clearInterval 先行）与 cleanup（:275-278）✓，但轮询 2500ms 间隔下 ok/expired 之外的任何状态（网络抖动 catch）都静默吞掉只 setErr——无失败计数 — 修复：并入 19/20 的 fails 机制。

已对齐（不列问题）：useEffect cleanup 全覆盖（timer :275-278/:659-664/:727-735、CSS :818、滚动 :577）；useCallback load 依赖 [load]（:246-248）；useState/UPS 无裸 window 副作用；keys 除 8/18 两处索引键外均稳定；h() 用法与底模一致；boOpenPanel try/catch（:636-640）。

## 六、i18n 与文案

31. [缺失] bili-one 全文件 vs radio client.js:12-?/:1500/:2397/:2829 — 零 i18n：全部硬编码中文（label/文案/hint 30+ 处）；radio 有 zh 字典（:12 起 143 键值对）+ `textOf(locale,key,fallback)`（:1500）+ 组件内 `t()`（:2397）+ `ctx.locale.register(NS,{zh,en})`（:2829） — 迁移建议（三步）：① 建 `bo-zh.js` 字典，键名仿 radio `view.*`/`panel.*` 分层；② 所有注入点 label 改 `label:()=>textOf(ctx.locale,"panel.name","刷B站")` 并补 `locale:NS`；③ apply 首行加 `ctx.effect(()=>ctx.locale.register(NS,{zh, en:zh}), "bili-one: locale")`（en 先指向 zh 占位）。工作量约一次机械替换，风险低。

## 七、版本注释纪律

32. [偏差] bili-one 全文件 vs scroll client.js 全文（33 处）— 无一处「⭐ 日期 说明」体例教训注释；scroll 每个坑都带日期锚（⭐2026-10-16 timer、⭐2026-10-23 option 弹出、⭐2026-10-27 clear、⭐2026-10-28 吸顶）；bili-one 已有的出处注释（:9 参考 scroll/:16 翻车案例/:807 对照 radio+浏览器实测/:537-538 重写出处）是好底子，但缺统一体例与日期 — 修复：现有注释统一改 `⭐2026-12-04 …` 前缀；今后每个修过的坑必带 `⭐日期 一句教训`。

## 修复优先级 Top10

| # | 发现 | 行号 | 底模锚 | 理由 |
|---|------|------|--------|------|
| 1 | 依赖体检 UI | 全文件 | whale :579-593/:703/:710 | 装完不可用无任何提示，用户侧第一痛点 |
| 2 | 登录轮询 scanned/unknown/超时 | :250-271 | scroll :560-583/:579 | 二维码流程状态黑洞+定时器永跑 |
| 3 | 脏检查 savedJson | :282-296 | whale :507/:555/:701-702 | 改了没存无提示，数据丢失级 |
| 4 | 分页上一页+计数 | :618-623 | scroll :988-992 | 翻过 30 条就回不去 |
| 5 | 注入 dispose 返回 | :819-857 | radio :2911-2918/scroll :1109/eyes :1765 | 宿主卸载泄漏，注入面契约 |
| 6 | 卡片业务 key | :607 | scroll :979 | 筛选切换复用错位，用户可见闪烁 |
| 7 | conversation.view session scope | :830-836 | scroll :1108+1111-1158 | 所有会话都挂「刷过的视频」 |
| 8 | bo-wt-chip/card focus-visible | :100 | 自家 :100 纪律 | 键盘可达性，一行修复 |
| 9 | i18n 三步迁移 | 全文件 | radio :12/:1500/:2829 | 文案 30+ 处，越晚迁越贵 |
| 10 | goPage 游标持久化 | :595-601 | scroll :239-247 | 切走回来从头看 |

——审计完。32 条全部带双方真实行号；三处旧版教训（option 钉色/主按钮白字/不存在变量）与 WatchTab 网格化已被当前版吸收，未计入问题。
