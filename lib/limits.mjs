// 资源护栏：N 参数拼成一行命令时在哪一层拦、拦什么（能力覆盖矩阵 §5.2）。
// 边界（2026-12-11 大肥鱼定，四条）：
//   1) 拦在 box 层 execute 入口（她接线），不在 lib 各散点、绝不在桥端——
//      桥端 mcp_server.py 是 vendor，副本会被 channel-gate 的 syncBridgeCopy 覆盖回去；
//   2) 上限读 cfg.limits，没有就用下面这套默认；
//   3) 超限是预算不是错误：压回上限、返回里带 {clamped:true, from, to}，不报错打断；
//   4) 不做动态调整口（bili_requirements 之类），配置覆盖够用，吸收完再展开。
// 参数识别不用 op 白名单（66 个 op 会变，写死必漏），用「参数名表 + op 组覆盖」两层；
// 表未命中就不拦——保守：漏了只是漏，误伤会改坏正常调用。
// page/pn 是页码不是数量，不 clamp：一次只取一页，页码大不等于账单大。

// 通用数量参数名（不含页码 page/pn）
export const SIZE_PARAMS = new Set([
  'limit', 'num', 'count', 'ps', 'top', 'frames', 'pages', 'size',
])

// 参数名 → 影响面档位（分档按影响面，不按 op）
const KEY_TIER = {
  limit: 'page', num: 'page', count: 'page', ps: 'page', top: 'page',
  frames: 'media',
  size: 'list',
  pages: 'pages',
}

// 默认档位上限；cfg.limits 同名键覆盖（cfg.limits 整个缺席也 OK）
const LIMITS_DEFAULTS = Object.freeze({
  page: 100,   // 分页类：一次网络分页最多拉多少条
  media: 60,   // 媒体类：一次抽帧/看片最多多少帧
  list: 5000,  // 清单类：分区/清单全量最多多少条
  pages: 10,   // pages：一次翻页命令最多翻几页（每页=一次请求，这个真危险）
})

// op 组覆盖：op 名命中正则时该参数的上限覆盖档位默认（更严或更宽都允许）
const OP_OVERRIDES = [
  { key: 'limit', re: /search|hot|rank/, cap: 50 },   // 搜索/榜单类一次别拉太多
  { key: 'frames', re: /watch|frame|storyboard/, cap: 60 },
  { key: 'size', re: /zone|categor|region/, cap: 5000 },
]

// clampArgs(op, args, cfg) → { args, clamped }
//   args    原样入参（不动原对象，返回浅拷贝）
//   clamped [{key, from, to}] 被压回的参数清单；没有压回就是 []
export function clampArgs(op, args, cfg) {
  const user = (cfg && typeof cfg === 'object' && cfg.limits && typeof cfg.limits === 'object')
    ? cfg.limits : {}
  const limits = { ...LIMITS_DEFAULTS, ...user }
  const src = (args && typeof args === 'object') ? args : {}
  const out = { ...src }
  const clamped = []

  for (const key of Object.keys(src)) {
    if (!SIZE_PARAMS.has(key)) continue
    const raw = src[key]
    // 非正数（0/负数/字符串/NaN）不拦：那是业务语义或格子自己要报的话术
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) continue
    const tier = KEY_TIER[key]
    if (!tier) continue
    let cap = limits[tier]
    for (const o of OP_OVERRIDES) {
      if (o.key === key && o.re.test(op)) { cap = o.cap; break }
    }
    if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) continue
    if (raw > cap) {
      out[key] = cap
      clamped.push({ key, from: raw, to: cap })
    }
  }
  return { args: out, clamped }
}
