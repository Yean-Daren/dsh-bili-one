/**
 * lib/seek-mark.mjs —— 双层历史断点续播（矩阵 §5.2 P2 widget）
 * ============================================================================
 * 服务端清单（remote）+ 本地秒表（local）两层合成播放位置：
 *   本地 remember 记 {key: 秒, at}；merge 时两边都有取较大秒（进度远的为准）。
 * 纯逻辑 + 注入 now()；文件坏了当空表，不抛。
 * ============================================================================
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 合法秒：非负有限数（非法当「没记过」） */
function validSec(sec) {
  return Number.isFinite(sec) && sec >= 0 ? sec : null
}

/** 读本地表：坏文件/结构不对当空表，不抛 */
function loadMarks(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const out = {}
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const sec = validSec(v.sec)
        if (sec !== null) out[k] = { sec, at: Number.isFinite(v.at) ? v.at : 0 }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** 原子写（tmp+rename）；失败静默 false */
function saveMarks(file, data) {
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
 * 双层断点续播工厂。
 * @param {object} o
 * @param {string} o.file 本地秒表文件路径
 * @param {() => number} [o.now] 时钟注入（默认 Date.now）
 */
export function makeSeekMark({ file, now = Date.now } = {}) {
  if (!file || typeof file !== 'string') throw new Error('makeSeekMark: file 必填')

  let marks = loadMarks(file)

  /** remember(key, sec)：本地记一笔；非法秒当没记过（不写脏数据） */
  function remember(key, sec) {
    const k = String(key ?? '')
    const s = validSec(sec)
    if (s === null) return { ok: false, why: 'invalid sec' }
    marks[k] = { sec: s, at: now() }
    const saved = saveMarks(file, marks)
    return { ok: true, sec: s, persisted: saved }
  }

  /** recall(key) → 秒数 | null */
  function recall(key) {
    const k = String(key ?? '')
    return marks[k] ? marks[k].sec : null
  }

  /**
   * merge(remoteList)：服务端清单合入本地。
   * remoteList 形如 [{key, sec} | {bvid, sec}]（key 字段兼容 key/bvid）。
   * 两边都有 → 取较大秒；只在一侧 → 用那一侧。
   * 返回逐 key 的裁决记录 [{key, localSec, remoteSec, picked, why}]。
   */
  function merge(remoteList) {
    const list = Array.isArray(remoteList) ? remoteList : []
    const out = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const k = String(item.key ?? item.bvid ?? '')
      if (!k) continue
      const remoteSec = validSec(item.sec)
      if (remoteSec === null) continue // 非法秒的远程条目直接跳过

      const local = marks[k]
      const localSec = local ? local.sec : null
      let picked, why
      if (localSec === null) {
        picked = remoteSec
        why = 'only-remote'
      } else if (remoteSec > localSec) {
        picked = remoteSec
        why = 'remote-ahead'
      } else if (localSec > remoteSec) {
        picked = localSec
        why = 'local-ahead'
      } else {
        picked = localSec
        why = 'equal'
      }
      if (picked !== localSec) marks[k] = { sec: picked, at: now() }
      out.push({ key: k, localSec, remoteSec, picked, why })
    }
    if (out.length) saveMarks(file, marks)
    return out
  }

  /** export()：当前全部断点 {key: {sec, at}}（快照拷贝） */
  function exportMarks() {
    const out = {}
    for (const [k, v] of Object.entries(marks)) out[k] = { sec: v.sec, at: v.at }
    return out
  }

  return { remember, recall, merge, export: exportMarks }
}
