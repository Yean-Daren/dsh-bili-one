/**
 * lib/pool.mjs —— 推荐池的评分纯函数
 * ============================================================================
 * 吸收自 dsh-bili-jar/lib/pool.mjs（MIT，1226 行里的纯函数部分）。
 *
 * 为什么只搬这一半：jar 的 buildPool 会自己发搜索请求、自己维护池文件，
 * 那套东西 bili-one 已经有了（bili.search + 51 op）。真正值得搬的是
 * **打分规则** —— jar 头注释的原话是「这一层完全不碰 LLM。规则写在这儿，
 * 所以行为可复现、可解释、可回放」。bili-one 的 bili_recommend 现在直接
 * 吐 B 站推荐流，没有任何可解释性；这批函数补的就是这个。
 *
 * 搬过来的函数（全部纯函数，无 I/O、无网络、无状态）：
 *   hitTerm / spamScore / ageOf / ratesOf / affinityDelta / nicheScore
 *   orderSlotsFor / axisSim / termsOf
 *
 * 适配改动（与上游的差异，逐条记）：
 *   1. 上游 nodeFor(axis) 读的是 jar 自己的轴树（内置 4 根 + 用户树）；
 *      bili-one 的 interests 是 string[]，所以这里 buildAxis() 把每个词
 *      包成一根最小轴（search/groups 各一个词、无子簇）。轴树整套没搬 ——
 *      那是 1651 行预设数据，搬进来等于把 jar 的一半装进 bili-one，
 *      而 bili-one 的兴趣来自用户配置，不需要出厂预设。
 *   2. 上游 ratesOf 读 it.raw?.like 等嵌套字段；bili-one 的 MCP 返回是
 *      扁平结构（like/coin/favorites/danmaku 在顶层），这里两个位置都认。
 *   3. 上游 nicheScore 依赖池内 tag 文档频率（tagDf / total），
 *      bili-one 没有长期池，所以由调用方现算一次传进来。
 * ============================================================================
 */

import { bonusOf as upTierBonus } from './ups.mjs'

/** 一件条目的标题党分：0 = 正常，1 = 满屏感叹号 + 满嘴劲爆 */
const SPAM_RE = /劲爆|震惊|突发|速看|惊了|笑死|必看|不看后悔|全网|史上最|破防|泪目|干惨|炸了|凉了|最坏打算|做好准备/g

/**
 * 标题党打分。
 * 规则来自 jar：命中词每个 0.5，第二个及以后的感叹号每个 0.25，封顶 1。
 * 「第二个起」是关键 —— 标题里一个叹号很正常，连着叹才算信号。
 */
export function spamScore(title) {
  const s = String(title || '')
  const hits = (s.match(SPAM_RE) || []).length
  const bangs = (s.match(/[!！]/g) || []).length
  return Math.min(1, hits * 0.5 + Math.max(0, bangs - 1) * 0.25)
}

const daysAgo = (ts) => {
  const s = Number(ts)
  if (!Number.isFinite(s) || s <= 0) return 99
  return (Date.now() / 1000 - s) / 86400
}

/**
 * 条目「多少天前」；没有可靠 pubdate 时返回 null。
 *
 * daysAgo 对缺失日期按 99 天算（当「很老」处理），适合日期窗口过滤；
 * 打分和统计要知道「未知」和「很老」是两回事，所以用这个。
 */
export function ageOf(it) {
  const s = Number(it?.pubdate)
  if (!Number.isFinite(s) || s <= 0) return null
  return (Date.now() / 1000 - s) / 86400
}

const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0))

const fmtDur = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`

/**
 * 互动率。满分刻度：点赞 8%、投币 3%、收藏 4%、弹幕 2%
 *
 * 刻度不是拍的 —— B 站热门区的实际分布大致就在这个量级，
 * 拿它当分母，1.0 意味着「这条在该指标上已经到头部水平」。
 */
export function ratesOf(it) {
  const play = Number(it?.play) || 0
  const like = Number(it?.like ?? it?.raw?.like ?? 0)
  const coin = Number(it?.coin ?? it?.raw?.coin ?? 0)
  const fav = Number(it?.favorites ?? it?.raw?.favorites ?? 0)
  const dm = Number(it?.danmaku ?? it?.raw?.danmaku ?? 0)
  if (!play) return { likeRate: 0, coinRate: 0, favRate: 0, danmakuRate: 0, like: 0, coin: 0, fav: 0, dm: 0 }
  return {
    likeRate: clamp01(like / play / 0.08),
    coinRate: clamp01(coin / play / 0.03),
    favRate: clamp01(fav / play / 0.04),
    danmakuRate: clamp01(dm / play / 0.02),
    like, coin, fav, dm,
  }
}

/**
 * 亲和度增量：这条视频该给它的作者/标签加多少分。
 *
 * aff 结构（由调用方从 ledger / feedback 折出来）：
 *   { ready, authors: Map<mid,次数>, dislikes: Map<mid,次数>,
 *     tags: Map<tag,次数>, tagDislikes: Map<tag,次数> }
 *
 * 上下限全部写死（作者 +0.10 / -0.16、标签合计 -0.05~+0.03、总分 -0.2~+0.12）——
 * 单条视频的亲和度不该能压过全部其它信号，这是 jar 的取舍。
 */
export function affinityDelta(it, aff) {
  if (!aff || !aff.ready) return 0
  const up = String(it.mid || it.author || '')
  const upLikes = aff.authors?.get(up) || 0
  const upDislikes = aff.dislikes?.get(up) || 0
  let tagDelta = 0
  for (const tag of (it.tags || []).slice(0, 6)) {
    tagDelta += (aff.tags?.get(tag) || 0) * 0.004
    tagDelta -= (aff.tagDislikes?.get(tag) || 0) * 0.006
  }
  tagDelta = Math.max(-0.05, Math.min(0.03, tagDelta))
  return Math.max(-0.2, Math.min(0.12,
    Math.min(0.10, upLikes * 0.04) - Math.min(0.16, upDislikes * 0.07) + tagDelta))
}

/**
 * 小众 tag 分：这条视频的 tag 在池子里越罕见，分越高。
 *
 * 目的是不让「必剪创作 / 高能」这类大标签把长尾内容挤掉。
 * 取「最罕见的 3 个 tag」的平均稀有度 —— 只要有几个具体标签就算数，
 * 不要求每条都小。
 *
 * @param {object} it 候选
 * @param {Map<string,number>} [tagDf] 池内 tag 出现次数
 * @param {number} [total] 池子规模
 */
export function nicheScore(it, tagDf, total) {
  // 没有 tag 就返回 null，不是 0：
  //   0 的意思「算了，这条很大众」，null 的意思「上游没给 tag，这项不适用」。
  // B 站的 homepage 推荐流（x/web-interface/wbi/index/top/feed/rcmd）只给
  // bvid/title/owner/stat/duration/pubdate，tname 与 tag 都是 None —— 实测确认。
  // 把这个区别留在返回值里，调用方与 _why 才不会被 0 误导。
  if (!tagDf || !total) return null
  const tags = Array.from(new Set((it.tags || []).map((x) => String(x).toLowerCase().trim()).filter(Boolean)))
  if (!tags.length) return null
  const rarity = tags
    .map((t) => 1 - Math.min(1, (tagDf.get(t) || 0) / total))
    .sort((a, b) => b - a)
    .slice(0, 3)
  return Number((rarity.reduce((a, b) => a + b, 0) / rarity.length).toFixed(4))
}

/**
 * 排序槽：最后一个槽换成 pubdate，其余 totalrank。
 *
 * B 站搜索的 order 参数一次只能用一个，所以「分槽」= 把同一次搜索拆成
 * 「按综合排」「按最新排」两次请求，各占几个名额 —— 这是 jar 拿来
 * 避免「同一天的同一批热门」反复出现的手段。
 */
export function orderSlotsFor(count) {
  const n = Math.max(1, Math.round(Number(count) || 1))
  if (n === 1) return ['totalrank']
  return [...Array(n - 1).fill('totalrank'), 'pubdate']
}

const isAscii = (s) => /^[\x00-\x7F]+$/.test(s)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 命不命中一个词（5 字符以内的 ASCII 词按词边界，否则 ai 会命中 detail） */
export function hitTerm(hay, term) {
  const t = String(term).toLowerCase().trim()
  if (!t) return false
  if (isAscii(t) && t.length <= 5) return new RegExp(`(^|[^a-z0-9])${esc(t)}([^a-z0-9]|$)`, 'i').test(hay)
  return hay.includes(t)
}

/**
 * 把 interests 的一个词包成一根最小轴。
 *
 * 上游的轴是树（一级 + 子簇 + 分区先验 + 否决词），bili-one 只有词表。
 * multi 段（groups 超过一组）的上游语义是「领域词必须命中 tag」——
 * 这里没有 tag 维度可依赖，所以单组轴即可，qualified 等价于「命中」。
 */
export function buildAxis(word) {
  const w = String(word || '').trim()
  if (!w) return null
  return { search: [w], groups: [[w]], subs: [], cats: [], none: [] }
}

/**
 * 一条视频有多贴近一根轴。
 *
 * 上游版带子簇与分区先验；这里 subs/cats 恒空，所以 sim 退化成
 * 「命中比例 0.85 + 命中个数 0.15」。保留 hitTerm 的 ASCII 词边界，
 * 因为「ai 命中 detail」这类误判在中文标题里真实存在。
 *
 * @returns {{sim:number, qualified:boolean, hits:string[], sub:string, vetoed:boolean, catHit:boolean}}
 */
export function axisSim(item, axis) {
  // 注意：不能用 `axis.search` 判断 —— 传字符串时 `'耳机'.search` 是
  // String.prototype.search 方法（truthy），会把字符串当成轴对象用。
  const t = Array.isArray(axis?.search) ? axis : buildAxis(axis)
  if (!t) return { sim: 0, qualified: false, hits: [], sub: '', vetoed: false, catHit: false }

  const tags = (item?.tags || []).map((x) => String(x).toLowerCase())
  // 除了 title 与 tags，把 author 也算进来：B 站推荐流不带 tags，
  // 但作者名是现成的（如「动漫区 UP」），能让 axisSim 在无 tag 时不至于全 0。
  const hay = (String(item?.title || '') + ' ' + String(item?.author || '') + ' ' + tags.join(' ')).toLowerCase()

  const empty = { sim: 0, qualified: false, hits: [], sub: '', vetoed: false, catHit: false }
  if ((t.none || []).some((w) => hitTerm(hay, w))) return { ...empty, vetoed: true }

  const all = t.groups || []
  const hits = []
  let groupHits = 0
  all.forEach((g) => {
    const hit = g.find((w) => hitTerm(hay, w))
    if (hit) { groupHits += 1; hits.push(hit) }
  })

  const ratio = all.length ? groupHits / all.length : 0
  const partial = Math.min(1, hits.length / 3)
  const sim = Math.min(1, ratio * 0.85 + partial * 0.15)

  return {
    sim: Number(sim.toFixed(3)),
    qualified: all.length > 0 && groupHits === all.length,
    hits, sub: '', vetoed: false, catHit: false,
  }
}

/**
 * 这根轴这一轮用哪几个检索词。
 *
 * 上游：前两个固定，第三个从子簇里按小时轮换 ⇒ 每天搜到的东西不一样。
 * bili-one 没有子簇，所以只剩 base（也就是词本身）—— 保留函数是为了
 * 以后接轴树时调用方不用改。
 */
export function termsOf(axis, hour = new Date().getHours(), max = 3) {
  const cap = Math.max(1, Math.min(5, Math.round(Number(max) || 3)))
  // 同 axisSim：字符串的 .search 是 String.prototype.search，不能拿来判断
  const t = Array.isArray(axis?.search) ? axis : buildAxis(axis)
  if (!t) return []
  const base = (t.search || []).slice(0, 2)
  const subs = t.subs || []
  const sub = subs.length ? subs[Math.abs(hour) % subs.length] : null
  const list = [...base, sub?.terms?.[0]].filter(Boolean)
  return Array.from(new Set(list)).slice(0, cap)
}

/**
 * 给一批候选打分并排序 —— 这批函数的组合用法，也是 bili_recommend 的未来形态。
 *
 * 权重沿用 jar 的量级（质量主导、新鲜度次之、亲和度微调、小众与反标题党做修正），
 * 但因为 bili-one 的候选来自 B 站推荐流（已经过一轮排序），
 * 这里把新鲜度的权重压低了：推荐流里出现 3 天前的视频是常态，不是缺陷。
 *
 * @param {Array} items 候选
 * @param {{affinity?:object, interests?:string[], tagDf?:Map, total?:number}} opts
 * @returns {Array} 每个元素在原对象上挂 _score / _why，按分降序
 */
/** 两套打分权重（吸收自 dsh-bili-jar/lib/pool.mjs），各自合计 1.00 */
export const WEIGHTS = {
  news: { sim: 0.30, like: 0.15, coin: 0.12, fav: 0.12, fresh: 0.10, sub: 0.06, play: 0.05, multi: 0.04, niche: 0.06 },
  evergreen: { sim: 0.30, like: 0.15, coin: 0.12, fav: 0.12, fresh: 0.02, sub: 0.06, play: 0.08, multi: 0.04, niche: 0.11 },
}

export function rankCandidates(items, opts = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : []
  const axes = (opts.interests || []).map((x) => (x && typeof x === 'object' && Array.isArray(x.search) ? x : buildAxis(x))).filter(Boolean) // 矩阵 :249：可传轴树节点（groups/subs/none）或兼容旧字符串
  const aff = opts.affinity || null
  // 权重：jar 原版是 quality .55 / fresh .15 / fit .15 / niche .10 / aff - spam .15。
  // 但 jar 的「轴」是它自己长出来的，fit 只是其中一个参考；bili-one 的 interests
  // 是用户显式配的，用户意图该更重。所以配了兴趣时把 quality 让 0.10 给 fit
  // （.45 / .15 / .25 / .10），没配兴趣时保持原版权重，行为对得上材料。
  const fitW = axes.length ? (opts.fitWeight ?? 0.25) : 0.15
  const qualW = axes.length ? (1 - fitW - 0.15 - 0.10) : 0.55

  const upsMap = new Map((Array.isArray(opts.upsList) ? opts.upsList : []).filter((u) => u && u.mid != null).map((u) => [String(u.mid), u]))
  const scored = list.map((it) => {
    const q = ratesOf(it)
    const age = ageOf(it)
    const spam = spamScore(it.title)
    const niche = nicheScore(it, opts.tagDf, opts.total)
    const affD = affinityDelta(it, aff)

    // 有的条目没 tags / 有的没 pubdate，缺什么就跳过什么，不拿默认值冒充
    const quality = (q.likeRate * 0.5 + q.coinRate * 0.25 + q.favRate * 0.15 + q.danmakuRate * 0.1)
    // 时效：news 用 14 天线性衰减到 0；evergreen 用 365 天软衰减（不把老片一律清零）
    const mode = opts.freshness === 'evergreen' ? 'evergreen' : 'news'
    const window = opts.freshWindow ?? (mode === 'evergreen' ? 365 : 14)
    const fresh = age === null ? 0 : Math.max(0, 1 - age / window)
    const fit = axes.length ? Math.max(...axes.map((a) => axisSim(it, a).sim)) : 0

    // niche 为 null（上游没给 tag）时按 0 计入，权重不让位：
    // 让位会让「有 tag 的条目」和「没 tag 的条目」分数分布不同，排序就不可比了。
    // null 只影响 _why 的展示（告诉调用方这项不适用），不影响分数口径。
    const nicheVal = niche === null ? 0 : niche
    // 熟人名单加分（矩阵 :265）：fromUpList 且 3 天内发布才加，regular +0.08 / observing +0.04
    let upBonus = 0
    const upMid = String(it.mid ?? it.author_mid ?? (it.owner && it.owner.mid) ?? '')
    if (it.fromUpList === true && age !== null && age <= 3 && upMid) {
      const hit = upsMap.get(upMid) || (it.tier ? { tier: it.tier } : null)
      if (hit) upBonus = Number(hit.bonus) || upTierBonus(hit.tier)
    }
    const score = quality * qualW + fresh * 0.15 + fit * fitW + nicheVal * 0.10 + affD - spam * 0.15 + upBonus

    return Object.assign(it, {
      _score: Number(score.toFixed(4)),
      _why: {
        quality: Number(quality.toFixed(3)),
        fresh: Number(fresh.toFixed(3)),
        fit: Number(fit.toFixed(3)),
        niche: niche === null ? null : Number(niche.toFixed(3)),
        affinity: Number(affD.toFixed(3)),
        spam: Number(spam.toFixed(3)),
        up: Number(upBonus.toFixed(3)),
        age: age === null ? null : Number(age.toFixed(1)),
        weights: { quality: qualW, fresh: 0.15, fit: fitW, niche: 0.10, spam: -0.15, up: Number(upBonus.toFixed(2)), freshness: mode },
      },
    })
  })

  return scored.sort((a, b) => b._score - a._score)
}

/** 兼容导入：老调用方只想要「多久以前」的中文 */
export function humanAge(it) {
  const d = ageOf(it)
  if (d === null) return ''
  if (d < 1) return '今天'
  if (d < 30) return `${Math.floor(d)} 天前`
  if (d < 365) return `${Math.floor(d / 30)} 个月前`
  return `${Math.floor(d / 365)} 年前`
}

/** 32 位可复现随机（mulberry32）：同 seed 同序列 —— 排序出问题能重放。 */
export function mulberry32(seed) {
  let a = Number(seed) >>> 0
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const gumbelOf = (rng) => -Math.log(-Math.log(Math.max(1e-9, Math.min(1 - 1e-9, rng()))))

/** 0–1 的 diversity → 噪声幅度：0 → 0，1 → 0.10 */
export function diversityToTau(d) {
  const v = Math.max(0, Math.min(1, Number(d) || 0))
  return Number((0.10 * v).toFixed(3))
}

/**
 * 多样性重排（吸收自 dsh-bili-jar pool.mjs applyDiversity）：
 * 前 keepTop 名固定，其余按 _score（无则 score）加 Gumbel 噪声再排 ——
 * 等价于按 softmax(score/tau) 加权抽样，只需排序一次。
 * tau<=0 或条目数<=keepTop 时原样返回拷贝。不改原数组。
 */
export function applyDiversity(items, opts = {}) {
  const list = Array.isArray(items) ? items : []
  const tau = Number(opts.tau) || 0
  const keepTop = Math.max(0, Number(opts.keepTop) || 0)
  if (tau <= 0 || list.length <= keepTop) return list.slice()
  const rng = mulberry32(opts.seed ?? 1)
  const head = list.slice(0, keepTop)
  const rest = list.slice(keepTop)
    .map((it) => ({ it, key: (Number(it && (it._score ?? it.score)) || 0) + tau * gumbelOf(rng) }))
    .sort((a, b) => b.key - a.key)
  return [...head, ...rest.map((x) => x.it)]
}

/**
 * 硬过滤（吸收自 dsh-bili-jar pool.mjs buildPool 的 passesHard）：
 * 时长 minMinutes~maxMinutes、最低播放 minPlay、充电（isCharge/is_charge）、直播回放（REPLAY_RE 命中标题/作者）。
 * 纯函数，不改原条目；返回 {kept, keptCount, dropped:{dur,charge,replay,lowPlay}, droppedTotal}。
 */
export const REPLAY_RE = /直播回放|回放|录播|直播录像|直播切片|直播实录/

export function hardFilter(items, opts = {}) {
  const list = Array.isArray(items) ? items : []
  const minSec = Math.max(0, Number(opts.minMinutes) || 0) * 60
  const maxSec = Math.max(0, Number(opts.maxMinutes) || 0) * 60
  const minPlay = Math.max(0, Number(opts.minPlay) || 0)
  const allowCharging = opts.allowCharging === true
  const allowReplay = opts.allowReplay === true
  const dropped = { dur: 0, charge: 0, replay: 0, lowPlay: 0 }
  const kept = []
  for (const it of list) {
    if (!it) continue
    const dur = Number(it.duration) || 0
    const play = Number(it.play ?? (it.stat && it.stat.view)) || 0
    if (minSec && dur < minSec) { dropped.dur += 1; continue }
    if (maxSec && dur > maxSec) { dropped.dur += 1; continue }
    if (!allowCharging && (it.isCharge === true || it.is_charge === true)) { dropped.charge += 1; continue }
    if (!allowReplay && (REPLAY_RE.test(String(it.title || '')) || REPLAY_RE.test(String(it.author || '')))) { dropped.replay += 1; continue }
    if (minPlay && play < minPlay) { dropped.lowPlay += 1; continue }
    kept.push(it)
  }
  const droppedTotal = dropped.dur + dropped.charge + dropped.replay + dropped.lowPlay
  return { kept, keptCount: kept.length, dropped, droppedTotal }
}

/**
 * 防回音室（吸收自 dsh-bili-jar pool.mjs enforceEchoCap / capCuratedEcho）：
 * 片单里「熟人来源」（fromUpList === true）最多 cap 条；超出的从 ranking 找非熟人在原位替换。
 */
export function enforceEchoCap(picked, ranking, { cap = 1, taken = new Set(), exclude = new Set() } = {}) {
  const listP = Array.isArray(picked) ? picked : []
  const listR = Array.isArray(ranking) ? ranking : []
  const inPicked = new Set(listP.map((p) => p && p.bvid).filter(Boolean))
  let echoNow = listP.filter((p) => p && p.fromUpList).length
  let trimmed = 0
  for (let i = listP.length - 1; i >= 0 && echoNow > cap; i -= 1) {
    if (!(listP[i] && listP[i].fromUpList)) continue
    const alt = listR.find((c) => c && !c.fromUpList && !taken.has(c.bvid) && !inPicked.has(c.bvid) && !exclude.has(c.bvid))
    if (!alt) break
    taken.delete(listP[i].bvid)
    inPicked.delete(listP[i].bvid)
    listP[i] = alt
    taken.add(alt.bvid)
    inPicked.add(alt.bvid)
    echoNow -= 1
    trimmed += 1
  }
  return trimmed
}

export function capCuratedEcho(main, shortlist, cap) {
  const listM = Array.isArray(main) ? main : []
  const have = new Set(listM.map((x) => x && x.bvid))
  const spare = (Array.isArray(shortlist) ? shortlist : []).filter((x) => x && !x.fromUpList && !have.has(x.bvid))
  const out = listM.slice()
  let echo = out.filter((x) => x && x.fromUpList).length
  let trimmed = 0
  for (let i = out.length - 1; i >= 0 && echo > cap; i -= 1) {
    if (!(out[i] && out[i].fromUpList)) continue
    const alt = spare.shift()
    if (!alt) break
    out[i] = { ...alt, why: alt.why || '' }
    echo -= 1
    trimmed += 1
  }
  return { main: out, trimmed, echo }
}

/** 按 mid 列表给条目打熟人标记（fromUpList），返回新数组不改原条目 */
export function markFromUps(items, mids) {
  const set = new Set((Array.isArray(mids) ? mids : []).map((m) => String(m)))
  return (Array.isArray(items) ? items : []).map((it) => {
    const mid = String((it && (it.mid ?? it.author_mid ?? (it.owner && it.owner.mid))) ?? '')
    return { ...it, fromUpList: Boolean(mid && set.has(mid)) }
  })
}

export { fmtDur, clamp01, daysAgo }
