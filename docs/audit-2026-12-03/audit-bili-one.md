# bili-one 自身结构审计（2026-12-03，子代理 audit-bili-one，只读）

## 高（3）
1. package.json:14-25 files[] 缺 box/ —— index.js:69 `import './box/registry.mjs'`，npm 打包安装会断（目录链接不受影响）
2. 4 个死模块 287 行：lib/budget.mjs(47)/lib/token-gate.mjs(41)/lib/uvfetch.mjs(175)/lib/platform-runtime.mjs(24) 全域零引用（uvfetch→platform-runtime 互引除外）
3. 版本漂移：package.json:3=0.2.0 vs client.js:4=v0.3.0 / client.js:568=v0.4.0 / index.js:1790=v0.4.1

## 中（5）
4. UA 常量 4 处重复：lib/bili.mjs:15、lib/debrief.mjs:29、lib/login.mjs:23、lib/wbi.mjs:29（仅 wbi 导出）
5. WatchTab 绕过 api() 裸 fetch 不查 r.ok：client.js:529-534（401/500 报笼统「读取失败」）
6. 样式双源：client.js:694-708 内联复制 .bo-chip(:83)；WatchTab :541-547 全内联脱离全局规则
7. 15 个 .bak：.bak/20261118/ 内 8 件 + 根 4 件（client.js.bak-qwen-ui1/client.js.bak-ui3/index.js.bak-minimax-writeguard-*/index.js.bak-qwen-ui1）+ box/groups.mjs.bak-qwen-mmfix + lib/config.mjs.bak-qwen-ui1 + lib/state.mjs.bak-qwen-ui1
8. 超大模块：lib/personality.mjs 585 行；index.js 2063 行（§3 看与读 450 行）；client.js 766 行 3 个 UI 面

## 低（3）
9. 命名不一致：humanism-errors.mjs vs humanity.mjs；tick() 3 处同名异义（client.js:588/:656/index.js:~1765）；status() 2 处（lib/humanity.mjs:167、lib/ledger.mjs:237）；.bak 时间戳三四种格式
10. test/ 杂物 7 件：.deep.log/.probe.log/.search.log/.tmp/.tmp-hm/.tmp-hm2/.tmp-hm3
11. cordis.patch.yml:10 enabled:true 硬编码无说明

## UI 渲染缺失（4）
- BiliHeaderChip：无 aria-label（FooterChip:691 有）
- Switch(:133 checkbox)：无 aria-label/role
- Tabs(:414)：有 aria-selected 无 role=tablist/tab/aria-controls
- BiliIcon(:616-624 svg)：无 aria-hidden

## 正面项
6 注入点全 try/catch(:731-761)；conversation.view 注入 slots.has() 防重(:735)；定时器唯一 60s tick(index.js:1765)+8s boot(:1769) 包 ctx.effect cleanup(:1771-1783) 无泄漏；错误模式统一 setErr+bo-err+busy 锁；api()(:96-113) res.ok+body.ok+401/403 中文。

## 结构事实
工具 47 个（box.add 剥前缀成 op，defineTool 门面 :1941-1949）；HTTP 9 端点（/api/bili-one :1912-1930：history/config×2/status/me/login/start/poll/cookie/run）；lib 26 模块 ≈4413 行（最大 personality 585/traffic 377/wbi 341）；注入 6 槽（settings.section:723 order7 / conversation.view:735 order40 / sidebar.panellist:743 order6 / main:748 / sidebar.footer.action:753 order114 / conversation.session.header.actions:758 order50）；组件 10 个；CSS ~40 条全 .bo-*（h('style') :331/:401）；内联 style 16 处 ≈29%。
