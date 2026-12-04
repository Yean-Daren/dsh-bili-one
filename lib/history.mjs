// lib/history.mjs — 观看历史列表（纯 JS 路线，不碰 MCP）
//
// 接口：GET https://api.bilibili.com/x/web-interface/history/cursor
//   ps / direction(forward|back) / history_type=0。
//   翻页游标（2026-11-18 真机探针实测）：API 返回的 data.cursor 形如
//   { max, view_at, business, ps }，下一页要把 cursor.max → max、cursor.view_at → view_at
//   带回去才能翻页；max_ai_id / cloud_update_tm 传了会被 API 忽略（保留入参做透传，
//   兼容旧包备份语义，但真翻页靠 max/view_at）。
//   direction=forward 实测是「继续往旧」翻（view_at 递减），back 同样往旧；方向语义以
//   返回 list 的时间为准。
//   该路径不在 lib/wbi.mjs 的 SIGNED_PATHS 白名单里，必须显式 { signed: true }
//   走 wbi 签名 —— 和备份里 web-interface 类接口的带参方式同一语义。
//
// 错误约定：api.get() 在 code!=0 时抛 `code=NNN（message）`，这里 catch 后
//   把 code / message 原样带回 { ok:false, code, message }，不粉饰。

const CURSOR_PATH = '/x/web-interface/history/cursor'

/** timeline/view_at 秒 → 本地 YYYY-MM-DD HH:mm */
function fmtLocal(sec) {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n * 1000)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 秒 → mm:ss / h:mm:ss */
function fmtDur(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0))
  if (!Number.isFinite(n) || n <= 0) return ''
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = n % 60
  const p = (x) => String(x).padStart(2, '0')
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`
}

/** 从一条历史里解出 bvid：item.bvid → goods_v2 → short_link/uri 里的 BV 号 */
function extractBvid(item) {
  const direct = String(item?.bvid || (item?.history && item.history.bvid) || '')
  if (/^BV[0-9A-Za-z]{10}$/.test(direct)) return direct
  const goods = item?.goods_v2 ?? item?.goods
  const g = String(goods?.bvid || '')
  if (/^BV[0-9A-Za-z]{10}$/.test(g)) return g
  const hay = [item?.short_link, item?.uri, item?.url, goods?.short_link]
    .filter(Boolean)
    .join(' ')
  const m = hay.match(/BV[0-9A-Za-z]{10}/)
  return m ? m[0] : ''
}

/**
 * 拉一页观看历史。
 * @param {object} o
 * @param {object} o.cred       凭证（{ sessdata, bili_jct, buvid3, dedeuserid }）
 * @param {object} o.api        lib/wbi.mjs createApi() 实例（签名/退避/缓存都在它身上）
 * @param {number} [o.ps=20]    每页条数，上限 30
 * @param {'forward'|'back'} [o.direction='forward']  翻页方向（实测两者都往旧；语义见文件头）
 * @param {number} [o.max=0]       翻页游标：上一页 cursor.max（真正生效的游标）
 * @param {number} [o.viewAt=0]    翻页游标：上一页 cursor.view_at（真正生效的游标）
 * @param {number} [o.maxAiId=0]      兼容旧包语义，透传 max_ai_id（API 实测忽略）
 * @param {number} [o.cloudUpdateTm=0] 兼容旧包语义，透传 cloud_update_tm（API 实测忽略）
 * @returns {Promise<{ok:boolean, list?:Array, cursor?:object, code?:number, message?:string, why?:string}>}
 */
export async function historyList({
  cred,
  api,
  ps = 20,
  direction = 'forward',
  max = 0,
  viewAt = 0,
  maxAiId = 0,
  cloudUpdateTm = 0,
  // B站官方 history_type（v0.4.3 审计#9 补）：archive=投稿视频(默认)/live=直播/mini-video/article/pgc 等；0=全部
  historyType = 0,
}) {
  if (!api) return { ok: false, why: 'historyList 缺 api 实例（lib/wbi.mjs createApi）' }
  if (!cred?.sessdata) return { ok: false, why: '没有可用凭证（SESSDATA 缺失），先看 op=status 的 loggedIn' }

  const n = Math.max(1, Math.min(30, Number(ps) || 20))
  const dir = direction === 'back' ? 'back' : 'forward'
  const params = {
    ps: n,
    direction: dir,
    history_type: Number(historyType) || 0,
  }
  // 真正生效的翻页游标（真机实测）：max + view_at
  const maxN = Number(max) || 0
  const viewN = Number(viewAt) || 0
  if (maxN > 0) params.max = maxN
  if (viewN > 0) params.view_at = viewN
  // 旧包语义透传（API 实测会忽略，仅为兼容调用方）
  const aiN = Number(maxAiId) || 0
  const cloudN = Number(cloudUpdateTm) || 0
  if (aiN > 0) params.max_ai_id = aiN
  if (cloudN > 0) params.cloud_update_tm = cloudN

  let data
  try {
    data = await api.get(CURSOR_PATH, params, cred, { signed: true })
  } catch (e) {
    const msg = String(e?.message || e)
    const cm = msg.match(/code=(-?\d+)/)
    const mm = msg.match(/（(.*)）/s)
    return {
      ok: false,
      code: cm ? Number(cm[1]) : undefined,
      message: mm ? mm[1] : msg,
    }
  }

  const rawList = Array.isArray(data?.list) ? data.list : []
  const list = rawList.map((it) => {
    const bvid = extractBvid(it)
    return {
      title: String(it?.title || it?.show_title || (it?.live_playcopy ?? '') || ''),
      url: bvid ? `https://www.bilibili.com/video/${bvid}` : String(it?.short_link || it?.uri || ''),
      bvid,
      part: String(it?.part || ''),
      up: String(it?.author_name || it?.author?.name || ''),
      watched_at: fmtLocal(it?.timeline ?? it?.view_at),
      duration_text: fmtDur(it?.duration),
      // 封面直链（历史接口自带）：前端仍走 /cover 代理（防盗链 + 不把用户 IP 交给 B站 CDN，姿势照 bili-scroll coverFor）
      pic: String(it?.pic || it?.cover || ''),
      // 类型名（普通视频/直播/短视频…）：WatchTab 徽章+筛选 chips 的数据源
      badge: String(it?.tag_name || it?.badges?.[0]?.text || ''),
      // 观看进度秒数（官方字段，0=刚开始看；对比 duration 可知看完没）+ 官方文字版
      progress: Number(it?.progress) || 0,
      progress_text: String(it?.progress_text || ''),
    }
  })

  return { ok: true, list, cursor: data?.cursor ?? {} }
}
