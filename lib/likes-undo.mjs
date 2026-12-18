/**
 * lib/likes-undo.mjs —— 撤销上一次点赞（矩阵 :218 点赞账本：⚠️ 半 → ✅）
 *
 * 纯逻辑，不做网络请求：找「最近一次点赞」、成功后把账本回退。
 * 真正发请求在 index.js 的 POST /likes/undo（走 call + 写闸，vendor bili_triple 的 unlike 模式）。
 *
 * 账本结构（见 index.js runTriple）：
 *   state.tripleLog   [{ bvid, mode:'like'|'coin'|'fav', at, forced }] 最近 300 条
 *   state.tripledMap  { [bvid]: ['like','coin','fav'] } 最近 200 条
 *   state.uncertainWrites { [`${bvid}:like`]: {...} }
 */

const isLike = (e) => e && (e.mode === 'like' || e.mode === 'triple') && e.bvid

/** 最近一条还记在账上的点赞（先查 tripleLog，再退 tripledMap） */
export function lastLiked(state) {
  const log = Array.isArray(state?.tripleLog) ? state.tripleLog : []
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]
    if (isLike(e)) return { bvid: String(e.bvid), at: e.at || '', source: 'log' }
  }
  const map = state?.tripledMap && typeof state.tripledMap === 'object' ? state.tripledMap : {}
  const keys = Object.keys(map).filter((k) => Array.isArray(map[k]) && map[k].includes('like'))
  if (keys.length) return { bvid: keys[keys.length - 1], at: '', source: 'map' }
  return null
}

/** 指定 bvid 时必须账本里有「赞」的记录（没点过就不允许凭空撤） */
export function findUndoTarget(state, bvid) {
  const b = String(bvid || '').trim()
  if (!b) return lastLiked(state)
  const map = state?.tripledMap?.[b]
  const log = Array.isArray(state?.tripleLog) ? state.tripleLog : []
  const seen = (Array.isArray(map) && map.includes('like'))
    || log.some((e) => e && String(e.bvid) === b && (e.mode === 'like' || e.mode === 'triple'))
  if (!seen) return null
  return { bvid: b, at: '', source: 'arg' }
}

/** 取消赞成功后的账本回退：tripledMap 去掉 like；tripleLog 去掉最后一条该 bvid 的 like；清掉该条的 uncertain 标记 */
export function markUnliked(state, bvid) {
  const b = String(bvid || '').trim()
  if (!state || !b) return false
  let changed = false
  const map = state.tripledMap
  if (map && Array.isArray(map[b]) && map[b].includes('like')) {
    map[b] = map[b].filter((m) => m !== 'like')
    if (!map[b].length) delete map[b]
    changed = true
  }
  const log = Array.isArray(state.tripleLog) ? state.tripleLog : null
  if (log) {
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i]
      if (e && String(e.bvid) === b && (e.mode === 'like' || e.mode === 'triple')) {
        log.splice(i, 1)
        changed = true
        break
      }
    }
    state.tripleLog = log
  }
  const unk = state.uncertainWrites
  if (unk && typeof unk === 'object' && Object.prototype.hasOwnProperty.call(unk, `${b}:like`)) {
    delete unk[`${b}:like`]
    changed = true
  }
  return changed
}
