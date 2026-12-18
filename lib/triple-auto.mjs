// 自动三连闭环的纯逻辑：从刷站报告里挑出「值得看」的 BV 号。
// 判定顺序：报告里标「档位：值得看」的段 → 一段都没标就退到 lastBvs（按报告顺序，最多 max 条）。
const BV_G = /BV[0-9A-Za-z]{10}/g
const BV_ONE = /BV[0-9A-Za-z]{10}/

export function parseReportBvs(text) {
  return [...new Set(String(text ?? '').match(BV_G) ?? [])]
}

/** 这份文本像不像一份刷站报告（有档位行 + 有 BV） */
export function looksLikeReport(text) {
  const s = String(text ?? '')
  return /档位[：:]/.test(s) && BV_ONE.test(s)
}

/**
 * @param {string} text 报告正文
 * @param {string[]} [lastBvs] 最近一轮的 BV（按出现顺序）
 * @param {number} [max] 最多挑几条（默认 5）
 * @returns {{targets: string[], source: 'report'|'lastBvs'|'none'}}
 */
export function pickTripleTargets(text, lastBvs = [], max = 5) {
  const src = String(text ?? '')
  const sections = src.split(/^#{1,6}\s*(?=BV)/m).slice(1)
  const important = []
  for (const sec of sections) {
    const head = sec.match(BV_ONE)
    if (!head) continue
    if (/档位[：:]\s*值得看/.test(sec) && !important.includes(head[0])) important.push(head[0])
  }
  const pool = important.length ? important : (Array.isArray(lastBvs) ? lastBvs : [])
  const targets = []
  for (const b of pool) {
    const m = String(b).match(BV_ONE)
    if (m && !targets.includes(m[0])) targets.push(m[0])
    if (targets.length >= (max | 0 || 5)) break
  }
  return { targets, source: important.length ? 'report' : (targets.length ? 'lastBvs' : 'none') }
}

/**
 * 报告行 → 宿主代点（矩阵 :217）：模型只写 `✅ 赞 · BV · 理由` 一行，宿主解析后走 runTriple 同一套闸。
 * 认的动作：赞/点赞/赞了→like，投币/币→coin，收藏/藏→fav，三连→triple。
 * 行首可带 `- ` / `* `；动作与 BV、BV 与理由之间用 ·•-—:：,，或空白分隔；同一 (action,bvid) 去重。
 */
const INTENT_RE = /^[ \t]*(?:[-*][ \t]*)?(?:✅|☑️?|√)[ \t]*(赞|点赞|赞了|投币|币|收藏|藏|三连)[ \t·•\-—:：,，]*(BV[0-9A-Za-z]{10})[ \t]*(?:[·•\-—:：,，][ \t]*)?(.*?)[ \t]*$/gm
const INTENT_ACTION = { 赞: 'like', 点赞: 'like', 赞了: 'like', 投币: 'coin', 币: 'coin', 收藏: 'fav', 藏: 'fav', 三连: 'triple' }

export function parseLikeIntents(text) {
  const out = []
  const seen = new Set()
  for (const m of String(text ?? '').matchAll(INTENT_RE)) {
    const action = INTENT_ACTION[m[1]]
    const bvid = m[2]
    const reason = String(m[3] || '').trim()
    const key = action + ':' + bvid
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ action, bvid, reason })
  }
  return out
}
