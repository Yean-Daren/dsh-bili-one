// lib/ignore.mjs —— 不想理的人（矩阵 :353）
// ============================================================================
// 吸收自 dsh-bili-interactor lib/ignore.js。
// ⚠️ 不是「拉黑」：不做任何 B 站层面的拉黑/屏蔽，对方照样能评论、能 @；
// 只是插件自己不再把这个人当候选回复。纯本地记录，不联网。
// 作用域按 (bvid, uid)：同一个视频里烦过我，换个视频还可以理他。
// 存储：<dataDir>/ignored.json
//   { "BVxxx#12345": { bvid, uid, uname, at, rounds, reason } }
// 纯逻辑/读写都走传入的 dir，index.js 负责接线。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname as pdirname } from 'node:path'

/** ignored.json 路径（跟 paths 同一棵树） */
export function ignoredFile(dir) {
  return join(dir, 'ignored.json')
}

export const ignoreKey = (bvid, uid) => String(bvid || '') + '#' + String(uid || '')

function readFileMap(file) {
  if (!file || !existsSync(file)) return {}
  try {
    const o = JSON.parse(String(readFileSync(file, 'utf8') || '{}'))
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {}
  } catch {
    return {}
  }
}

function writeMap(file, map) {
  try {
    if (!file) return false
    mkdirSync(pdirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(map, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

/** 全部记录（对象，键 BV#uid） */
export function readIgnored(dir) {
  return readFileMap(ignoredFile(dir))
}

/** 列表（数组，按 at 倒序） */
export function listIgnored(dir) {
  const m = readIgnored(dir)
  return Object.values(m).sort((a, b) => (Date.parse(b?.at) || 0) - (Date.parse(a?.at) || 0))
}

/** 这个人在这个视频下，我是不是已经不想理了（返回记录或 null） */
export function isIgnored(dir, bvid, uid) {
  if (!bvid || !uid) return null
  const map = readIgnored(dir)
  return map[ignoreKey(bvid, uid)] || null
}

/** 记下来。rounds = 聊了多少轮才决定不聊的 */
export function addIgnored(dir, { bvid, uid, uname, rounds, reason } = {}) {
  if (!bvid || !uid) return false
  const mid = Number(uid)
  if (!Number.isFinite(mid) || mid <= 0) return false
  const file = ignoredFile(dir)
  const map = readFileMap(file)
  map[ignoreKey(bvid, uid)] = {
    bvid: String(bvid),
    uid: String(uid),
    uname: String(uname || '').slice(0, 40),
    at: new Date().toISOString(),
    rounds: Number(rounds) || 0,
    reason: String(reason || '').slice(0, 120),
  }
  return writeMap(file, map)
}

export function removeIgnored(dir, bvid, uid) {
  const file = ignoredFile(dir)
  const map = readFileMap(file)
  const k = ignoreKey(bvid, uid)
  if (!map[k]) return false
  delete map[k]
  return writeMap(file, map)
}

export function clearIgnored(dir) {
  return writeMap(ignoredFile(dir), {})
}

/**
 * 数一数我在这个视频下、跟这个人来回聊了多少轮。
 * 只算成功的、真正发出去的那几条（ok === true）；账本行 kind 认 reply/replyback。
 */
export function countRounds(ledger, bvid, uid) {
  if (!bvid || !uid) return 0
  let n = 0
  for (const r of Array.isArray(ledger) ? ledger : []) {
    if (!r || r.ok !== true) continue
    const k = r.kind ?? r.type
    if (k !== 'replyback' && k !== 'reply') continue
    if (String(r.bvid || '') !== String(bvid)) continue
    if (String(r.toUid || r.uid || '') !== String(uid)) continue
    n++
  }
  return n
}

/** 工具入口：读 / 改「不想理的人」清单（与 /ignored 路由同一套语义） */
export function runIgnoredAction(dir, args = {}) {
  const a = args || {}
  const action = String(a.action || 'read')
  if (action === 'read') {
    const items = listIgnored(dir)
    return { ok: true, total: items.length, items }
  }
  if (action === 'add') {
    const bvid = String(a.bvid || ''), uid = String(a.uid || '')
    if (!bvid || !uid) return { ok: false, why: 'add 需要 bvid 和 uid' }
    const ok = addIgnored(dir, { bvid, uid, uname: a.uname, rounds: a.rounds, reason: a.reason })
    return { ok, total: listIgnored(dir).length }
  }
  if (action === 'remove') {
    const bvid = String(a.bvid || ''), uid = String(a.uid || '')
    if (!bvid || !uid) return { ok: false, why: 'remove 需要 bvid 和 uid' }
    const ok = removeIgnored(dir, bvid, uid)
    return { ok, total: listIgnored(dir).length }
  }
  if (action === 'clear') return { ok: clearIgnored(dir), total: 0 }
  return { ok: false, why: '未知 action（read/add/remove/clear）' }
}

/** 供 guard 用的判定：命中返回 true（带 bvid/uid 的项才判） */
export function shouldIgnore(dir, item) {
  const bvid = String(item?.bvid || '')
  const uid = String(item?.mid ?? item?.uid ?? '')
  if (!bvid || !uid || uid === '0') return false
  return !!isIgnored(dir, bvid, uid)
}
