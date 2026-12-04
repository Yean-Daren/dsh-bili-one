# 六同域仓分层审计（2026-12-03，子代理 audit-bili-peers，只读）

## 注册机制共性
defineTool(@deepseek-ai/dsh-tools)+ctx.tools.register；直传 options 会 parameters null（watch/index.js:2782-2783 注释）；pond tool() 包装器统一 output 净化+异常边界（index.js:838-843）

## 对比表
| 仓 | 分层 | http | state | 凭证 | 定时 |
|---|---|---|---|---|---|
| bili-pond v1.3.14 | 中（lib 7 模块但 index 3763 巨石） | Python MCP 桥 spawn | $DSH_HOME/bili-duty+stateDirOf 函数形态兼容 | 扫码 getSetCookie→$DSH_HOME | 60s×2 每回调 .catch（index.js:2082 未捕获 TypeError 带走宿主的教训） |
| bilibili-radio v0.1.0 | 弱（bili.js 1339 巨石） | biliJson retries+412(bili.js:123) | 无 | 匿名 | 无；大一统工具+systemPrompt.section 协议注入(index.js:284)；内嵌回环代理(:1226) |
| bili-watch v0.4.23 | 强（lib 27 模块单向依赖 cli-io→api→media→…） | 注入式 get/headers/clip(bili-api.mjs:1-40 三规矩) | writeJsonAtomic | CRED_FIELDS 单源+missingCredFields+迁移前校验(cred.mjs:1-24) | 无轮询；locks 心跳+unref(:320-322)；wbi 链 nav 401 也有 key(:192-200)；friendlyNetError 中文(:27-40) |
| bili-whale v1.0.4 | 好（壳/调度/worker/凭证四层） | guardedFetch(traffic.mjs) | ~/.dsh 共享配置 | 永不回显+nav 校验+redact(auth.js) | 多定时器+health.note 全上报(scheduler.js:755-770)；requestRejection 栅栏+回环降级(lib/index.js:217-233) |
| bili-widget v0.1.0 | 极简二层 | 声明式路由对象(index.js:136-248)+curl subprocess 单飞 cookie 预热(:38-56) | Map FIFO≤60(:106) | 游客 cookie | 前端 UI setInterval |
| cost-meter v1.9.95 | 构建型 src→lib(build.mjs 263 行) | — | worker 写账 | — | bootstrap 观察者先行+失败必 release |

## bili-one 对照建议（12 条，摘关键 6）
1. 单向依赖+三规矩成文（watch lib 头注释：不打印/不 import 上层/入口知识走参数注入 get/headers/clip）
2. HTTP 封装统一一个 api 模块（UA/Referer 默认头、Cookie 入口拼、friendlyNetError、412、clamp）
3. wbi 签名单点化（watch :192-200 链式：wbiKeys→wbiSign→getMixinKey→md5(query+mixin)，缓存带时间戳）
4. 凭证层补 CRED_FIELDS=['sessdata','bili_jct','buvid3','buvid4']+missingCredFields+迁移校验；存 $DSH_HOME/<pkg>/ 绝不写插件包目录；dshHomePath 函数形态坑
5. 定时器三纪律：回调必 .catch（pond 教训）+health.note+unref
6. 凭据永不回显+redact（whale auth.js）；面板路由挂 requestRejection+回环降级 diagnose
明确不必抄：Python MCP 桥/curl subprocess/匿名模式
