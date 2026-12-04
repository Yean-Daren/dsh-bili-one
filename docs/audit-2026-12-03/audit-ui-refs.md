# 四参考仓 UI 规范审计（2026-12-03，子代理 audit-ui-refs，只读）

## 各仓要点
- dsh-sidebar-account（client.js 351 行）：模块级外部 store + useSyncExternalStore(:212-214) 组件零 useState；publish 逐 listener try/catch(:114-121)；CSS 模板串(:52-95) + h('style')(:268/:277) 前缀 dsa-；--dsw-alias-* 全带 fallback；宽形态整套内联兜底(:283-284)；loaded!==true→null(:233)；降级 aria-disabled+preventDefault(:243-250)；refresh 30s 节流+catch 落错误态(:182-210)；触发面挂载/10min interval/visibilitychange/focus 全清(:326-340)；formatMoney 纯字符串(:136-150)；footer order 110>更新行100(:315-325)
- dsh-bili-scroll（client.js 1162 + index.js 3502 + lib 23 模块 + vendor mcp_server.py 2233）：settings.section order30(:1069)；conversation.view 动态注册/撤销(:1095-1101 scope:'session')；ScopeProbe 隐藏探针(:1111-1152)——无 sid 退回老行为/scopeCache 20s TTL/先 dropView 再探测/老宿主 r.ok!==true 退回+缓存/alive 旗标；input.left order5(:1153)；asJson res.ok+401/403 人话(:37-41)；credentials:'same-origin'(:42-48)；CSS data-bd-* 属性选择器(:64-160)+head 一次性注入(:1051-1052)+color-scheme 修深色下拉(:87-94)
- DeepSeek-Balance-Whale-Widget（whale-widget.js 22320 IIFE 无 React）：自有单位系统 --dshw-u calc(:588) 像素守恒；挂载点判定清单(:16-33 明确不用裸 [role=textbox] 防 pdf.js 误判)；200ms 合并节流(:41-52)；MutationObserver+2s 轮询无死线(:53-77 issue#102 死线+一次性闸门会让慢机器永久不出现)；transition 26 处：菜单 .15s opacity(:653)/.22s cubic-bezier(.34,1.3,.6,1)(:658)；徽章 10px/600/6px/1px 5px(:690-692)+-dev 红变体；注释纪律 vNNN+缘由；余额防清空 v794(:1367 拿到过就不被空值清)
- dsh-whale-musume（lib/client.js 778 + index.js 65 + assets 3 件）：webServer 必须 ctx.inject(['webServer'])(:32-33 apply 时 fiber 未建)；safeResolve 防穿越(:25-29)；MIME+Cache-Control 3600(:42)；BOOT_FLAG 防双启动(:26,:44-45)；slots 缺失→warn 跳过本体不受影响(:738-752)；TTS 桥 typeof 守卫(:718-736)；惰性 CJS 副作用在 factory 物化期→boot 调用位置(:775)；33 组件全内联 JSX style；--dsw-alias-* 带 fallback

## 13 条共性规范
1. Client bundle 约定 window.__ModuleLoader__.load({id,factory:(require)=>({apply,inject,__test?})})
2. 槽位两段式 slots.inject(名,()=>slots.register({name,id,order,…}))；inject=就绪信号；dispose 可撤销（bili-scroll ensureView/dropView 范本）
3. order 语义：settings 6/30、conversation.view 20、input.left 5、footer 110>100——同类错位+注释
4. 一次性启动闸门（clientCtx/__dshWhaleWidget/BOOT_FLAG）
5. null-guard：loaded!==true→null；依赖缺失→warn+跳过；老宿主→退回+缓存
6. 降级哲学：增强失败各自 try/catch+warn，不向上抛
7. 资源清理全清；t.unref?.() 长驻轮询；卸载先撤 UI 再探测
8. 请求纪律：res.ok+401/403 人话；credentials:'same-origin'；节流+TTL+定时刷新；拿到过不被空值清
9. CSS 三组织并存：组件内嵌 h('style')/全局一次性/独立文件宿主路由；前缀防撞+变量带 fallback+布局内联兜底
10. aria 纪律：aria-disabled+preventDefault；role:switch+aria-checked；aria-pressed；svg aria-hidden；:focus-visible；a:visited 压默认
11. i18n locale.register(NS,{zh,en})+ctx.effect
12. 版本化注释 vNNN/日期/issue+缘由
13. 宿主半端：静态资源 ctx.inject(['webServer'])+safeResolve+MIME+Cache-Control；effect(()=>dispose)
