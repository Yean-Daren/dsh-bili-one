/**
 * lib/later.mjs —— 待看清单 later.json（矩阵 §5.2「待看 `later.json`」）
 * ============================================================================
 * 轻量的「先码住，稍后再看」清单：按 bvid 去重，条目带 title / note / addedAt / doneAt。
 * 文件读写都兜住：读不到/坏文件当空清单，写失败返回 {ok:false, why} 不抛。
 * 注入 file，测试用临时文件。
 * ============================================================================
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 读 later.json（不存在/坏 JSON/结构不对 → 空数组） */
export function loadLater(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(data)) return { items: data.filter((it) => it && typeof it.bvid === 'string') }
    if (data && Array.isArray(data.items)) {
      return { items: data.items.filter((it) => it && typeof it.bvid === 'string') }
    }
  } catch { /* 空清单 */ }
  return { items: [] }
}

/** 原子写（tmp+rename）；失败返回 false */
export function saveLater(file, data) {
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

/** 归一 BV 号：trim，保留原样（不补 BV 前缀，交给调用方） */
const normBv = (bvid) => String(bvid ?? '').trim()

/**
 * 加一条：已有同 bvid 的就更新 title/note（不重复记）、清掉 done 标记；
 * 新条目记 addedAt（ISO 字符串，注入 now 给测试）。
 */
export function addLater(file, entry, now = () => new Date()) {
  const bvid = normBv(entry?.bvid)
  if (!bvid) return { ok: false, why: '缺 bvid' }
  const data = loadLater(file)
  const at = (now() instanceof Date ? now() : new Date(now())).toISOString()
  const i = data.items.findIndex((it) => it.bvid === bvid)
  if (i >= 0) {
    const it = data.items[i]
    if (entry.title !== undefined) it.title = String(entry.title)
    if (entry.note !== undefined) it.note = String(entry.note)
    delete it.doneAt
    it.updatedAt = at
    if (!saveLater(file, data)) return { ok: false, why: 'later.json 写不进去' }
    return { ok: true, added: false, item: it, count: data.items.length }
  }
  const item = {
    bvid,
    title: String(entry?.title ?? ''),
    note: String(entry?.note ?? ''),
    addedAt: at,
  }
  data.items.push(item)
  if (!saveLater(file, data)) return { ok: false, why: 'later.json 写不进去' }
  return { ok: true, added: true, item, count: data.items.length }
}

/** 标看完：打 doneAt；没这一条 → {ok:false, why} */
export function doneLater(file, bvid, now = () => new Date()) {
  const data = loadLater(file)
  const it = data.items.find((x) => x.bvid === normBv(bvid))
  if (!it) return { ok: false, why: '待看清单里没有这个 bvid' }
  it.doneAt = (now() instanceof Date ? now() : new Date(now())).toISOString()
  if (!saveLater(file, data)) return { ok: false, why: 'later.json 写不进去' }
  return { ok: true, item: it, count: data.items.length }
}

/** 删掉一条；没这一条 → {ok:false, why} */
export function removeLater(file, bvid) {
  const data = loadLater(file)
  const n = data.items.length
  data.items = data.items.filter((x) => x.bvid !== normBv(bvid))
  if (data.items.length === n) return { ok: false, why: '待看清单里没有这个 bvid' }
  if (!saveLater(file, data)) return { ok: false, why: 'later.json 写不进去' }
  return { ok: true, removed: true, count: data.items.length }
}

/** 看一眼：pending（未看完）/ done（看完）分开给 */
export function listLater(file) {
  const data = loadLater(file)
  const pending = data.items.filter((x) => !x.doneAt)
  const done = data.items.filter((x) => x.doneAt)
  return { ok: true, total: data.items.length, pending: pending.length, done: done.length, items: data.items }
}

/** 工厂：makeLater({file, now}) → {add, done, remove, list, load} —— 给 index.js 用 */
export function makeLater({ file, now = () => new Date() } = {}) {
  const has = () => typeof file === 'string' && file.length > 0
  return {
    file,
    exists: () => has() && existsSync(file),
    load: () => loadLater(file),
    add: (entry) => (has() ? addLater(file, entry, now) : { ok: false, why: '未配置 later.json 路径' }),
    done: (bvid) => (has() ? doneLater(file, bvid, now) : { ok: false, why: '未配置 later.json 路径' }),
    remove: (bvid) => (has() ? removeLater(file, bvid) : { ok: false, why: '未配置 later.json 路径' }),
    list: () => (has() ? listLater(file) : { ok: false, why: '未配置 later.json 路径' }),
  }
}
