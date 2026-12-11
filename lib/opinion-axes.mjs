import { asId } from './id.mjs' // 引文 rpid 保字符串（20 位过 Number 丢精度）
// lib/opinion-axes.mjs —— 把评论区压成「分歧轴」，不是压成摘要。
//
// 为什么跟摘要不一样：摘要会把「一半人骂一半人夸」抹成「评价两极」，
// 而分歧轴要保住「谁在什么问题上、各站哪边、原话是哪句」。
// 这里只做三件事：抽主题词 → 按主题聚合立场 → 每个立场挑代表引文。
// 一个字的观点都不改写，代表引文是评论原文，理由写清「凭什么归到这组」。
//
// 纯字符串处理，不引第三方分词。中文按 2-3 字滑窗取候选，靠「在多少条里
// 出现过」筛掉噪音；极性靠内置词表正负计数，判不出极性就归中立。

const STOP = new Set([
  '这个', '那个', '就是', '什么', '怎么', '可以', '没有', '真的', '都是', '还是',
  '但是', '因为', '所以', '如果', '虽然', '已经', '一样', '时候', '感觉', '觉得',
  '自己', '我们', '你们', '他们', '现在', '知道', '看到', '一下', '有点', '一直',
  '不是', '不能', '不会', '这么', '那么', '东西', '问题', '地方', '第一', '第二',
  '视频', 'up主', 'UP主', '主播', '作者', '评论', '内容',
])

const POS = new Set([
  '好看', '好听', '好活', '厉害', '优秀', '喜欢', '支持', '赞', '棒', '强', '牛', '帅',
  '可爱', '感动', '精彩', '有意思', '有趣', '舒服', '值', '推荐', '感谢', '谢谢',
  '笑死', '哈哈哈', '哈哈', '绝了', '绝', '顶', '良心', '泪目', '神作', '惊艳',
  '太真实', '真实', '到位', '过硬', '好家伙', 'respect', '爱了', '屌', 'diao',
  '好笑', '搞笑', '乐', '治愈', '审美', '质感', '带感', '上头', '圈粉', '共鸣',
])

const NEG = new Set([
  '难看', '难听', '垃圾', '差', '烂', '讨厌', '反对', '踩', '无聊', '尴尬',
  '恶心', '失望', '离谱', '假', '摆拍', '乱剪', '瞎剪', '水', '骗', '误导', '蹭',
  '拉胯', '崩', '尬', '劝退', '受不了', '浪费时间', '敷衍', '糊弄', '迷惑',
  '硬蹭', '过度', '翻车', '出戏', '油腻', '说教', '注水', '缝合', '偷懒', '低质',
  '不对劲', '莫名其妙', '看不下去', '劝退', '尴尬癌',
])

const CJK = /[\u4e00-\u9fff]/
const NOISE = /(https?:\/\/|\[.*?\]|@\S+|#\S+#)/g // 链接/表情码/@人/话题标签，不参与分词

function clean(s) {
  return String(s ?? '').replace(NOISE, ' ').replace(/\s+/g, ' ').trim()
}

/** 抽候选主题词：中文 2-3 字滑窗 + 英文单词，去停用词与纯数字。 */
export function tokenize(text, { minLen = 2, maxLen = 3 } = {}) {
  const s = clean(text)
  const out = new Set()
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9_+-]{1,}/g)) {
    const w = m[0].toLowerCase()
    if (w.length >= 2) out.add(w)
  }
  for (let i = 0; i < s.length; i++) {
    if (!CJK.test(s[i])) continue
    for (let n = minLen; n <= maxLen; n++) {
      const w = s.slice(i, i + n)
      if (w.length !== n || ![...w].every((c) => CJK.test(c))) break
      if (STOP.has(w)) continue
      out.add(w)
    }
  }
  return [...out]
}

/**
 * 极性：正词命中 − 负词命中，带否定翻转。
 * 「不觉得假」里的「假」前面三个字内有「不/没/别/无/非」，就算否定，翻到另一边。
 * 命中不了给 0（中立），不硬猜。返回命中词，理由能追溯。
 */
const NEGATOR = /[不没别无非]/
export function polarity(text) {
  const s = clean(text).toLowerCase()
  const scan = (dict) => {
    const out = []
    for (const w of dict) {
      let i = s.indexOf(w)
      while (i >= 0) {
        const before = s.slice(Math.max(0, i - 3), i)
        out.push({ w, negated: NEGATOR.test(before) })
        i = s.indexOf(w, i + w.length)
      }
    }
    return out
  }
  let pos = 0
  let neg = 0
  const hitPos = []
  const hitNeg = []
  for (const { w, negated } of scan(POS)) {
    if (negated) { neg++; hitNeg.push(`不${w}`) } else { pos++; hitPos.push(w) }
  }
  for (const { w, negated } of scan(NEG)) {
    if (negated) { pos++; hitPos.push(`不${w}`) } else { neg++; hitNeg.push(w) }
  }
  return { pos, neg, score: pos - neg, hitPos, hitNeg }
}

function sideOf(p) {
  if (p.pos > 0 && p.neg === 0) return 'support'
  if (p.neg > 0 && p.pos === 0) return 'oppose'
  if (p.pos > p.neg) return 'support'
  if (p.neg > p.pos) return 'oppose'
  return 'neutral'
}

const likeOf = (c) => {
  const n = Number(c?.like ?? c?.likeCount ?? c?.attr?.like ?? 0)
  return Number.isFinite(n) ? n : 0
}
const textOf = (c) => String(c?.content?.message ?? c?.text ?? c?.message ?? (typeof c?.content === 'string' ? c.content : '') ?? '').trim()

/** 一条评论值不值得被挑成代表：有字、有立场、赞数优先。 */
function scoreOf(c, p) {
  const t = textOf(c)
  if (!t) return -1
  const info = Math.min(t.length, 120) / 60 // 太短没信息量，太长不额外加分
  return likeOf(c) * 2 + Math.abs(p.score) * 3 + info
}

/**
 * 把评论压成分歧轴。
 * @param {Array} comments 原始评论数组（形如 {text, like, rpid, uname}）
 * @param {{minTopic?:number, topN?:number, perPole?:number}} opt
 * @returns {{axes:Array, curator:Array, stats:object}}
 */
export function buildAxes(comments, { minTopic = 2, topN = 5, perPole = 2 } = {}) {
  const list = Array.isArray(comments) ? comments : []
  const items = []
  const topicCount = new Map()

  for (const c of list) {
    const t = textOf(c)
    if (!t) continue
    const toks = tokenize(t)
    const p = polarity(t)
    items.push({ c, t, toks, p, side: sideOf(p), like: likeOf(c) })
    for (const w of new Set(toks)) topicCount.set(w, (topicCount.get(w) ?? 0) + 1)
  }

  // 只留「至少在 minTopic 条里出现」的主题词；越长越具体，短的更容易是噪音
  const topics = [...topicCount.entries()]
    .filter(([w, n]) => n >= minTopic && w.length >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, topN * 3)
    .map(([w]) => w)

  // 两条互斥的清理规则，都只为去掉滑窗碎片：
  // ① 长词比短词出现得更多 → 短词并进长词（"真的假" 并进 "真的一假"）
  // ② 长词与短词出现次数一样 → 长词是碎片，丢掉长词保住短词（"摆拍造" 丢，"摆拍" 留）
  const kept = topics.filter((w, i) => {
    const swallowedByLonger = topics.some((v, j) => j !== i && v.includes(w) && v.length > w.length && topicCount.get(v) > topicCount.get(w))
    if (swallowedByLonger) return false
    const isFragmentOfShorter = topics.some((v, j) => j !== i && w.includes(v) && w.length > v.length && topicCount.get(w) === topicCount.get(v))
    return !isFragmentOfShorter
  })

  const axes = []
  for (const topic of kept) {
    const hit = items.filter((it) => it.toks.includes(topic))
    if (!hit.length) continue
    const support = hit.filter((it) => it.side === 'support')
    const oppose = hit.filter((it) => it.side === 'oppose')
    const neutral = hit.filter((it) => it.side === 'neutral')
    // 一边有声音也出轴：一致意见同样是结论，`lean` 会明写 support/oppose 而不是 tie。
    // 只有两边都空（全是中立）才跳过——那不叫分歧，叫没人表态。
    if (!support.length && !oppose.length) continue
    const pick = (arr) => arr
      .slice()
      .sort((a, b) => scoreOf(b.c, b.p) - scoreOf(a.c, a.p))
      .slice(0, perPole)
      .map((it) => ({
        text: it.t,
        like: it.like,
        rpid: asId(it.c?.rpid) || asId(it.c?.id),
        uname: it.c?.uname ?? it.c?.user?.uname ?? '',
        why: it.side === 'support'
          ? `命中正面词 ${it.p.hitPos.join('/') || '（无，按相对极性）'}`
          : it.side === 'oppose'
            ? `命中负面词 ${it.p.hitNeg.join('/') || '（无，按相对极性）'}`
            : `正负词打平（${it.p.pos}/${it.p.neg}），归中立`,
      }))
    axes.push({
      topic,
      mentions: hit.length,
      support: support.length,
      oppose: oppose.length,
      neutral: neutral.length,
      lean: support.length === oppose.length ? 'tie' : support.length > oppose.length ? 'support' : 'oppose',
      poles: { support: pick(support), oppose: pick(oppose) },
      why: `「${topic}」在 ${hit.length} 条评论里出现（正面 ${support.length} / 负面 ${oppose.length} / 中立 ${neutral.length}）；代表引文按赞数与信息量挑，原话未改写`,
    })
  }

  axes.sort((a, b) => (b.support + b.oppose) - (a.support + a.oppose) || b.mentions - a.mentions)

  // 策展人：跨主题挑「最值得先看」的几条，赞数为主、信息量为辅，同人最多一条
  const seen = new Set()
  const curator = items
    .filter((it) => it.side !== 'neutral' && it.t.length >= 6)
    .sort((a, b) => scoreOf(b.c, b.p) - scoreOf(a.c, a.p))
    .filter((it) => {
      const who = it.c?.uname ?? it.c?.user?.uname ?? it.c?.mid ?? ''
      const k = `${who}`
      if (who && seen.has(k)) return false
      if (who) seen.add(k)
      return true
    })
    .slice(0, 5)
    .map((it) => ({
      text: it.t,
      like: it.like,
      rpid: asId(it.c?.rpid) || asId(it.c?.id),
      uname: it.c?.uname ?? it.c?.user?.uname ?? '',
      side: it.side,
      why: `赞 ${it.like}，长度 ${it.t.length}，极性 ${it.p.score > 0 ? '+' : ''}${it.p.score}`,
    }))

  return {
    axes: axes.slice(0, topN),
    curator,
    stats: {
      comments: list.length,
      usable: items.length,
      topics: kept.length,
      axisCount: Math.min(axes.length, topN),
      note: axes.length ? 'axes 是分歧结构，不是摘要；每条 poles 里是评论原文' : '这批评论没形成两边对打的主题（只有单边或全是情绪词），给 curator 就够',
    },
  }
}

/** 把 axes 压成给模型看的一小段文本（省 token，又不丢引文）。 */
export function renderAxes({ axes = [], curator = [] }, { maxAxes = 5, maxChars = 200 } = {}) {
  const lines = []
  for (const a of axes.slice(0, maxAxes)) {
    lines.push(`【${a.topic}】${a.support} 正 / ${a.oppose} 负 / ${a.neutral} 中 → ${a.lean}`)
    for (const p of [...(a.poles.support ?? []), ...(a.poles.oppose ?? [])]) {
      const t = p.text.length > maxChars ? `${p.text.slice(0, maxChars)}…` : p.text
      lines.push(`  ${p.like ? `[${p.like}赞]` : ''}${t}`)
    }
  }
  if (!lines.length) {
    if (curator.length) {
      lines.push('没有明显分歧，先看这几条：')
      for (const c of curator.slice(0, 3)) lines.push(`  ${c.like ? `[${c.like}赞]` : ''}${c.text.slice(0, maxChars)}`)
    } else {
      lines.push('没有明显分歧，也没有值得先看的评论（可能全是短评或没表态）。')
    }
  }
  return lines.join('\n')
}
