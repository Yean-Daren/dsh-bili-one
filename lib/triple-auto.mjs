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
