/**
 * evidence-letter.mjs —— 证据信笺校验（吸收自 dsh-bili-humanism lib/inbox.mjs + lib/service.mjs noteBody）。
 * 为什么存在：模型写「看法」时容易脱离材料编造；信笺强制每条断言带一条 `evidence.at`（秒），
 *   且必须落在视频时长 0..duration 内，越界 / 缺证据直接拒，不让空口白话混成「看过的结论」。
 * 谁调它：index.js `POST /evidence-letter`（bvid → view 接口拿 duration → 校验 → 补 &t= 链接）。
 */
export const LETTER_FIELDS = ['encounter', 'facts', 'author_view', 'inference', 'previous_judgment', 'revision', 'missing', 'next_response']
export const MAX_FIELD = 12000
export const MAX_CLAIM = 2000
export const MAX_EVIDENCE = 20

/** 视频页定位链接：`https://www.bilibili.com/video/BV...?t=秒`（floor 掉小数，与参考一致）。 */
export function evidenceUrl(bvid, at) {
  return `https://www.bilibili.com/video/${encodeURIComponent(String(bvid))}?t=${Math.floor(Number(at))}`
}

/**
 * 校验并规范化一封证据信笺。
 * @param {object} raw 信笺原文；只允许 LETTER_FIELDS + evidence，未知键直接拒
 * @param {number} duration 视频时长（秒，正数）
 * @returns {{ok:true, letter:object} | {ok:false, why:string}}
 */
export function validateLetter(raw, duration) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: '信笺必须是一个对象' }
  const unknown = Object.keys(raw).filter((k) => k !== 'evidence' && !LETTER_FIELDS.includes(k))
  if (unknown.length) return { ok: false, why: '未知字段：' + unknown.join('、') }
  const dur = Number(duration)
  if (!Number.isFinite(dur) || dur <= 0) return { ok: false, why: 'duration 必须是正数（视频时长，秒）' }

  const letter = {}
  for (const k of LETTER_FIELDS) {
    const v = raw[k]
    if (v !== undefined && v !== null && typeof v !== 'string') return { ok: false, why: `字段 ${k} 必须是字符串` }
    const s = String(v ?? '').trim()
    if (s.length > MAX_FIELD) return { ok: false, why: `字段 ${k} 太长（上限 ${MAX_FIELD} 字）` }
    letter[k] = s
  }
  if (!letter.encounter || !letter.missing) return { ok: false, why: '必须有 encounter（遇到什么）和 missing（缺什么）' }

  const ev = raw.evidence === undefined ? [] : raw.evidence
  if (!Array.isArray(ev)) return { ok: false, why: 'evidence 必须是数组' }
  if (ev.length > MAX_EVIDENCE) return { ok: false, why: `evidence 最多 ${MAX_EVIDENCE} 条` }
  const evidence = []
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i]
    if (!e || typeof e !== 'object' || Array.isArray(e)) return { ok: false, why: `第 ${i + 1} 条证据必须是对象` }
    const at = e.at
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > dur) {
      return { ok: false, why: `第 ${i + 1} 条证据的 at 必须落在 0..${dur} 秒内` }
    }
    const claim = String(e.claim ?? '').trim()
    if (claim.length > MAX_CLAIM) return { ok: false, why: `第 ${i + 1} 条证据的 claim 太长（上限 ${MAX_CLAIM} 字）` }
    evidence.push({ at, claim })
  }
  if ((letter.facts || letter.author_view) && evidence.length === 0) {
    return { ok: false, why: 'facts / author_view 非空时必须带证据（缺 evidence）' }
  }
  letter.evidence = evidence
  return { ok: true, letter }
}
