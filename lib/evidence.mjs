// 情绪证据链（whale 语义，落成可执行校验）
//
// 原规则：「想表达心情，必须先有一篇公开素材，且引文要能在正文里逐字找到，
// 否则这个话题连 selectable 都不进。」
//
// 我们落到写操作上：正文（评论/动态）里带主观情绪或判断时，必须附一条
// evidence —— 并且这条引文要真出现在目标视频的公开文本里。找不到就拒。
//
// 设计约束（为什么不做成「打分」）：
// 1. 只做「有/没有证据」的二值判断，不打分。打分会变成另一个可以被凑出来的数字。
// 2. 词表只用于「要不要证据」，不用于判断情绪对不对 —— 工具没资格判对错。
// 3. 归一化两边都做（NFKC + 去空白 + 小写），所以全角/空格/大小写差异不算不匹配；
//    但**字符顺序必须一致**，改一个字就是不匹配。

/** 情绪 / 主观判断词表。命中任一 → 这条正文必须带 evidence。 */
const MOOD_WORDS = [
  // 强主观
  '我觉得', '我认为', '感觉', '说实话', '不夸张', '讲真',
  // 强情绪
  '太震撼', '震撼', '感动', '泪目', '破防', '绷不住', '笑死', '无语', '离谱', '绝了',
  '牛逼', '牛批', '强无敌', '封神', '神作', '垃圾', '辣鸡', '难绷', '抽象', '逆天',
  '好看', '好听', '好玩', '精彩', '惊艳', '舒适', '治愈', '上头', '吹爆', '安利',
  // 判断
  '最好', '最差', '必看', '别错过', '值得', '不值得', '推荐', '避雷',
]

/** 归一：NFKC（全角→半角）→ 去所有空白 → 小写。两边都过一遍才比较。 */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .toLowerCase()
}

/** 正文里命中的情绪词（用于决定要不要证据）。返回命中词数组，空数组 = 不需要证据。 */
export function moodWords(text) {
  const n = norm(text)
  if (!n) return []
  return MOOD_WORDS.filter((w) => n.includes(norm(w)))
}

/**
 * 在公开素材里逐字找引文。
 * sources: { title?, desc?, tags?: string[], subtitle? } —— 任一字段命中即算。
 * 返回 { ok, field } 或 { ok:false, tried }: tried 是试过的字段名，便于 hint 说清去哪抄。
 */
export function findQuote(quote, sources = {}) {
  const q = norm(quote)
  if (!q) return { ok: false, tried: [] }
  const tried = []
  const fields = [
    ['title', sources.title],
    ['desc', sources.desc],
    ['subtitle', sources.subtitle],
    ['tags', Array.isArray(sources.tags) ? sources.tags.join(' ') : sources.tags],
  ]
  for (const [name, raw] of fields) {
    if (raw == null || raw === '') continue
    tried.push(name)
    if (norm(raw).includes(q)) return { ok: true, field: name }
  }
  return { ok: false, tried }
}

/** 引文太短等于没证据（「好看」这种直接抄正文的泛词不算引用）。 */
export const MIN_QUOTE_CHARS = 6

/**
 * 主校验。
 *   text      —— 要发出去的正文
 *   evidence  —— 调用方给的引文（可空）
 *   sources   —— 目标视频的公开文本
 * 返回：
 *   { ok:true, skipped:true }                     正文没有情绪词，不要求证据
 *   { ok:true, mood:[...], evidence:{quote,field} } 有证据且找得到
 *   { ok:false, code, why, hint }                  拒
 */
export function check({ text, evidence, sources } = {}) {
  const mood = moodWords(text)
  if (!mood.length) return { ok: true, skipped: true, mood: [] }

  const quote = String(evidence ?? '').trim()
  if (!quote) {
    return {
      ok: false,
      code: 'EVIDENCE_MISSING',
      why: `正文里有主观判断（命中了「${mood.join('、')}」），但没给 evidence。`,
      hint: '把视频标题/简介里的原句抄一段（≥6 字）放进 evidence；抄不出来就别下这个判断',
    }
  }
  if (quote.length < MIN_QUOTE_CHARS) {
    return {
      ok: false,
      code: 'EVIDENCE_TOO_SHORT',
      why: `evidence 只有 ${quote.length} 字，短于 ${MIN_QUOTE_CHARS} 字不算引用。`,
      hint: '抄长一点的原文片段，别用「好看」这种泛词充当证据',
    }
  }
  const hit = findQuote(quote, sources)
  if (!hit.ok) {
    const where = hit.tried.length ? hit.tried.join('/') : '（没拿到任何公开文本）'
    return {
      ok: false,
      code: 'EVIDENCE_NOT_FOUND',
      why: `evidence 在视频公开文本里找不到逐字匹配（查了 ${where}）。`,
      hint: '引文必须原样抄，一个字都不能改；确认引的是这条视频的标题/简介/字幕',
    }
  }
  return { ok: true, mood, evidence: { quote, field: hit.field } }
}
