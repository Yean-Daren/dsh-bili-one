/**
 * lib/verdicts.mjs —— 三档打分落盘（矩阵 :99「三档打分 值得看/可以看/不值当」）
 * ============================================================================
 * 刷站报告里每条视频有一行「**档位：值得看 / 可以看 / 不值当**」，此前只活在
 * 提示词里、没有字段也没有落盘。这里把档位解析出来，按 bvid 存进 verdicts.json：
 *   { items: { [bvid]: { bvid, verdict, at } } }
 * 解析规则（与 lib/triple-auto.mjs 的 pickTripleTargets 同源）：
 *   1) 按 `# 标题里带 BV` 分段，段内取第一处「档位：X」；
 *   2) 没有分段标题时，逐行找「档位：X」并与同一行/上一行里的 BV 配对；
 *   3) 只认三个档位词，越界/缺档 → 跳过（不猜）。
 * 读写都兜住：坏文件当空表，写失败返回 {ok:false, why}，不抛。
 * ============================================================================
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const VERDICTS = ['值得看', '可以看', '不值当']
const BK = VERDICTS[0]
const BK2 = VERDICTS[1]
const BK3 = VERDICTS[2]

const BV_RE = /BV[0-9A-Za-z]{10}/

/** 档位词归一：去空白与 markdown 星号，只认三个词，否则 null */
export function normVerdict(v) {
  const s = String(v ?? '').replace(/[*`_]/g, '').trim()
  return VERDICTS.includes(s) ? s : null
}

/** 文本 → [{bvid, verdict}]（按出现顺序去重，同 bvid 取第一次） */
export function parseVerdicts(text) {
  const s = String(text ?? '')
  const out = []
  const seen = new Set()
  const push = (bvid, verdict) => {
    const v = normVerdict(verdict)
    if (!v || !bvid || seen.has(bvid)) return
    seen.add(bvid)
    out.push({ bvid, verdict: v })
  }
  // 1) 分段：标题含 BV 的段（与 pickTripleTargets 同一刀）
  const sections = s.split(/^#{1,6}[ \t]*(?=BV)/m).slice(1)
  for (const sec of sections) {
    const head = sec.match(BV_RE)
    if (!head) continue
    const m = sec.match(/档位[ \t]*[：:][ \t]*\**\s*(值得看|可以看|不值当)/)
    if (m) push(head[0], m[1])
  }
  // 2) 兜底：没有分段标题的报告，按行找「档位：X」，同段最近的 BV 配对
  if (!out.length) {
    const lines = s.split(/\r?\n/)
    let lastBv = null
    let curBv = null
    for (const line of lines) {
      const bvs = line.match(/BV[0-9A-Za-z]{10}/g)
      if (bvs) curBv = bvs[0]
      const m = line.match(/档位[ \t]*[：:][ \t]*\**\s*(值得看|可以看|不值当)/)
      if (m) {
        // 同行有 BV 用同行的，没有用本节最近的 BV
        push(bvs ? bvs[0] : curBv, m[1])
      }
      if (bvs) lastBv = bvs[0]
    }
    void lastBv
  }
  return out
}

/** 读 verdicts.json（不存在/坏 JSON → 空表） */
export function loadVerdicts(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const items = data && typeof data === 'object' && !Array.isArray(data) && data.items
    return { items: items && typeof items === 'object' ? items : {} }
  } catch {
    return { items: {} }
  }
}

/** 原子写（tmp+rename）；失败返回 false */
export function saveVerdicts(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/**
 * makeVerdictStore({file, now, max}) —— 落盘表：
 *   record(bvid, verdict, at?)  记一条（同 bvid 覆盖档位、刷新时间）
 *   ingest(text)               报告正文 → 批量记，返回 {ok, stored, skipped, total}
 *   get(bvid) / list() / stats() / export()
 * 上限 max（默认 500）：超了按 at 老的最先淘汰。
 */
export function makeVerdictStore({ file, now = () => new Date(), max = 500 } = {}) {
  if (!file) throw new Error('makeVerdictStore: 缺 file')
  const atOf = (v) => {
    const d = v === undefined ? now() : v
    if (d instanceof Date) return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString()
    if (typeof d === 'number') return new Date(d).toISOString()
    const t = Date.parse(String(d))
    return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString()
  }
  const trim = (items) => {
    const keys = Object.keys(items)
    if (keys.length <= max) return items
    keys.sort((a, b) => String(items[a]?.at || '').localeCompare(String(items[b]?.at || '')))
    for (const k of keys.slice(0, keys.length - max)) delete items[k]
    return items
  }
  const store = {
    record(bvid, verdict, at) {
      const b = String(bvid ?? '').trim()
      const v = normVerdict(verdict)
      if (!b || !v) return { ok: false, why: !b ? '缺 bvid' : '档位只能是 值得看/可以看/不值当' }
      const data = loadVerdicts(file)
      data.items = trim(data.items)
      data.items[b] = { bvid: b, verdict: v, at: atOf(at) }
      data.items = trim(data.items)
      if (!saveVerdicts(file, data)) return { ok: false, why: 'verdicts.json 写不进去' }
      return { ok: true, item: data.items[b] }
    },
    ingest(text) {
      const list = parseVerdicts(text)
      if (!list.length) return { ok: true, stored: 0, skipped: 0, total: 0 }
      const data = loadVerdicts(file)
      const at = atOf()
      for (const it of list) data.items[it.bvid] = { bvid: it.bvid, verdict: it.verdict, at }
      data.items = trim(data.items)
      if (!saveVerdicts(file, data)) return { ok: false, stored: 0, skipped: list.length, total: list.length, why: 'verdicts.json 写不进去' }
      return { ok: true, stored: list.length, skipped: 0, total: list.length }
    },
    get(bvid) {
      const b = String(bvid ?? '').trim()
      if (!b) return null
      return loadVerdicts(file).items[b] || null
    },
    list() {
      const items = loadVerdicts(file).items
      return Object.values(items).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    },
    stats() {
      const items = Object.values(loadVerdicts(file).items)
      const counts = { [BK]: 0, [BK2]: 0, [BK3]: 0 }
      for (const it of items) if (counts[it.verdict] !== undefined) counts[it.verdict]++
      return { total: items.length, counts }
    },
    export() {
      return loadVerdicts(file).items
    },
  }
  return store
}
