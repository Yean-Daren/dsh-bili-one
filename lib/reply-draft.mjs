// lib/reply-draft.mjs —— 评论草稿箱（矩阵 §5.2 P2「待审回复队列 reply-draft」，whale 来的）
//
// 为什么要有这个文件：`bili_reply` 现在是「一调就发」。人在群里、模型自己
// 在跑的时候，这一下出去就是公开可见的评论 —— 而 98.9 万播放的《蓝色大肥鱼
// 清除插件》专扫没来由的 AI 评论。发之前不该只有一个「你确定吗」的口头提醒，
// 该有一条真的能看、能改、能弃的中间态。
//
// 所以拆成两步：
//   ① dryRun:true  → 只把这条评论存进草稿箱，不碰 B 站，返回草稿 id
//   ② draftId:xxx  → 从草稿箱取出来发（发送成功才把草稿标 sent）
// 中途不要了就走 bili_reply_draft 的 action:"drop"，**弃掉也留痕**——
// 「想说什么、最后没发」，跟「说了什么」一样是判断这份人格是否可信的证据。
//
// 落盘是「有上限的账本」：超过 max 条按写入时间淘汰最旧；坏文件当空账本读，
// 不让一个坏 json 把发评论这条路整个挡住。

import { atomicWriteJson, readJson } from './state.mjs'
import { asId } from './id.mjs' // rpid/root 保字符串：草稿箱里丢精度 = 发布时找不到目标

export const STORE_VERSION = 1
export const DEFAULT_MAX = 200
export const STATUSES = ['pending', 'sent', 'dropped']

function emptyStore() {
  return { v: STORE_VERSION, items: {} }
}

/** 读账本；缺文件/坏 json 都返回空账本（不抛） */
export function readStore(file) {
  const raw = readJson(file, null)
  if (!raw || typeof raw !== 'object' || typeof raw.items !== 'object' || !raw.items) return emptyStore()
  return { v: raw.v ?? STORE_VERSION, items: raw.items }
}

/** 草稿 id：时间可排序 + 一点随机防同毫秒撞车（人能读，别用uuid） */
export function newId(now = Date.now(), rand = Math.random()) {
  return `d${now.toString(36)}${Math.floor(rand * 1296).toString(36).padStart(2, '0')}`
}

function prune(items, max) {
  const ids = Object.keys(items)
  if (ids.length <= max) return items
  ids.sort((a, b) => (items[a].at || 0) - (items[b].at || 0))
  for (const id of ids.slice(0, ids.length - max)) delete items[id]
  return items
}

/**
 * 存一条草稿。entry 里要什么就存什么（本模块不理解语义，只负责保管）。
 * 返回 { ok, id } ；写盘失败返回 { ok:false, why }，调用方据此决定要不要继续发。
 */
export function saveDraft(file, entry = {}, { max = DEFAULT_MAX, now = Date.now() } = {}) {
  try {
    const store = readStore(file)
    const id = entry.id || newId(now)
    store.items[id] = {
      id,
      at: entry.at ?? now,
      status: 'pending',
      bvid: entry.bvid || '',
      text: String(entry.text || ''),
      // 长 ID 一律字符串：20 位 rpid 过 Number 会静默丢精度（lib/id.mjs）
      rpid: asId(entry.rpid),
      root: asId(entry.root),
      reason: String(entry.reason || ''),
      evidence: String(entry.evidence || ''),
      personaCandidateId: entry.personaCandidateId || '',
      personaSentence: entry.personaSentence || '',
    }
    store.items = prune(store.items, max)
    atomicWriteJson(file, store)
    return { ok: true, id }
  } catch (e) {
    return { ok: false, why: `草稿落盘失败：${e?.message || e}` }
  }
}

/** 取一条；没有返回 null */
export function getDraft(file, id) {
  if (!id) return null
  return readStore(file).items[String(id)] || null
}

/** 列草稿：默认只列 pending，按时间倒序 */
export function listDrafts(file, { status = 'pending', limit = 20 } = {}) {
  const items = Object.values(readStore(file).items)
    .filter((d) => (status === 'all' ? true : d.status === status))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
  return items.slice(0, Math.max(1, Math.min(Number(limit) || 20, 100)))
}

/**
 * 改状态。sent / dropped 都记时间与附加信息（比如发出后拿到的 rpid）。
 * 找不到草稿返回 { ok:false, why }。
 */
export function decideDraft(file, id, status, extra = {}, { now = Date.now() } = {}) {
  if (!STATUSES.includes(status)) return { ok: false, why: `不认识的状态 ${status}` }
  const store = readStore(file)
  const d = store.items[String(id)]
  if (!d) return { ok: false, why: `没有这条草稿：${id}` }
  d.status = status
  d.decidedAt = now
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null || v === '') continue
    // rpid/root 一律字符串落库：JSON.parse 之后长数字已经丢精度，存数字等于存错的 ID
    d[k] = k === 'rpid' || k === 'root' ? asId(v) : v
  }
  try {
    atomicWriteJson(file, store)
    return { ok: true, draft: d }
  } catch (e) {
    return { ok: false, why: `草稿状态回写失败：${e?.message || e}` }
  }
}
