// lib/cardwall.mjs —— 卡墙视图（按天分组的 16:9 封面卡片，吸收自 dsh-bili-scroll client.js cards 段）
//
// 纯函数：把一行一行「看过的视频」按天分组，日期从 watched_at / seen / date 取（YYYY-MM-DD 前缀），
// 取不到归到「更早」；组内保持原顺序，组间按日期新→旧排序。
// 服务端不读盘不发网不抛：任何坏输入当空表。

export function dayOf(it) {
  const raw = it?.watched_at ?? it?.watchedAt ?? it?.seen ?? it?.date ?? it?.view_at ?? ''
  const m = String(raw).match(/(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : ''
}

/** 按天分组：[{ day: '2026-12-18', items: [...] }, ...]，day 新→旧，空归 '' 排最后 */
export function groupByDay(items) {
  const map = new Map()
  for (const it of Array.isArray(items) ? items : []) {
    const d = dayOf(it) || ''
    if (!map.has(d)) map.set(d, [])
    map.get(d).push(it)
  }
  return [...map.entries()]
    .sort((a, b) => {
      if (a[0] === '') return 1
      if (b[0] === '') return -1
      return b[0].localeCompare(a[0])
    })
    .map(([day, list]) => ({ day, items: list }))
}

/** 卡片墙渲染前的整形（cover 缺省、href 兜底），纯函数 */
export function cardOf(it) {
  const bvid = String(it?.bvid || '')
  const href = String(it?.url || it?.uri || (bvid ? `https://www.bilibili.com/video/${bvid}` : ''))
  const cover = String(it?.pic || it?.cover || '')
  const title = String(it?.title || '(无标题)')
  const meta = [String(it?.badge || ''), String(it?.up || it?.author || ''), String(it?.duration_text || it?.duration || ''), it?.watched_at ? '看于 ' + String(it.watched_at) : '']
    .filter(Boolean).join(' · ')
  return { bvid, href, cover, title, meta }
}
