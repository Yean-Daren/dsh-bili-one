/**
 * lib/tile-limit.mjs —— 分批拼图限额（矩阵 §5.2 P2 nuko「分批拼图」）
 * ============================================================================
 * 纯计算，零 IO。三个铁规矩：单张拼图 ≤ perSheet 格、单图字节 ≤ maxBytes、
 * 一次最多回传 maxSheets 张。超出的帧计入 dropped，不许 NaN。
 * ============================================================================
 */

/**
 * 把 frames 帧切成拼图计划。
 * @param {number} frames 帧总数（非负整数；非法值按 0 处理，不 NaN）
 * @param {object} [o] { perSheet=9, maxSheets=4 }
 * @returns {{sheets:number[], dropped:number, why:string}}
 *   sheets[i] = 第 i 张拼图放几格；超过 maxSheets 能容纳的帧计入 dropped。
 */
export function planTiles(frames, { perSheet = 9, maxSheets = 4 } = {}) {
  // —— 参数兜底：非法一律回默认，不许 NaN 出门 ——
  const ps = Number.isFinite(perSheet) && perSheet >= 1 ? Math.floor(perSheet) : 9
  const ms = Number.isFinite(maxSheets) && maxSheets >= 1 ? Math.floor(maxSheets) : 4
  const n = Number.isFinite(frames) && frames >= 0 ? Math.floor(frames) : 0

  const capacity = ps * ms // 全部拼图能装下的总格数
  if (n === 0) {
    return { sheets: [], dropped: 0, why: 'no frames' }
  }

  const kept = Math.min(n, capacity)
  const dropped = n - kept
  const fullSheets = Math.floor(kept / ps)
  const rest = kept % ps
  const sheets = []
  for (let i = 0; i < fullSheets; i++) sheets.push(ps)
  if (rest > 0) sheets.push(rest) // 尾张不满格

  const why = dropped > 0
    ? `${n} 帧 > ${ms} 张×${ps} 格=${capacity}，丢 ${dropped} 帧`
    : `${n} 帧 → ${sheets.length} 张拼图`
  return { sheets, dropped, why }
}

/**
 * 校验一张拼图的字节与格数。
 * @returns {{ok:boolean, why:string, suggestSplit:number|0}}
 *   suggestSplit：超字节时建议拆成几张（按字节比例估，至少 2）；没超限为 0。
 */
export function checkSheet({ bytes, tiles }, { maxBytes = 4 * 1024 * 1024, perSheet = 9 } = {}) {
  const mb = Number.isFinite(maxBytes) && maxBytes >= 1 ? Math.floor(maxBytes) : 4 * 1024 * 1024
  const ps = Number.isFinite(perSheet) && perSheet >= 1 ? Math.floor(perSheet) : 9
  const b = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0 // 非法字节按 0（不 NaN）
  const t = Number.isFinite(tiles) && tiles >= 0 ? Math.floor(tiles) : 0

  if (t > ps) {
    return { ok: false, why: `${t} 格超过单张上限 ${ps} 格`, suggestSplit: Math.ceil(t / ps) }
  }
  if (b <= mb) {
    return { ok: true, why: `${b}/${mb} 字节，${t} 格`, suggestSplit: 0 }
  }
  // 超字节：按字节比例估建议张数（每张装 mb 比例的量），至少拆 2
  const ratio = b / mb
  const split = Math.max(2, Math.ceil(ratio))
  return {
    ok: false,
    why: `${b} 字节超过单张上限 ${mb}（${ratio.toFixed(2)}×），建议拆 ${split} 张`,
    suggestSplit: split,
  }
}
