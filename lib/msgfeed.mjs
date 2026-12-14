/**
 * lib/msgfeed.mjs —— 消息中心（msgfeed）直连层：信箱巡检不依赖 vendor MCP。
 * ============================================================================
 * 为什么有它：bili_inbox / bili_replies / bili_atme 原来全走 vendor MCP
 * （Python venv）。venv 没起 / mcpReady 失败时，最小的一格「看一眼有没有人找我」
 * 直接哑掉。msgfeed 四个接口带 cookie 直连就通（实测 2026-12-14）：
 *   unread / reply / at / like → code 0；sys_msg 404（不接）。
 *
 * 返回形状对齐 vendor mcp_server.py 的 _norm_feed，调用方（ops/mailbox.mjs）
 * 两条路看到的是同一个东西：{items:[{kind,id,mid,nickname,business_id,bvid,aid,
 * title,content,rpid,root,at}]}，unread 是扁平 11 字段。
 * 注入式：由 index.js 传 getJson / readCred（不 import 宿主内件，底模纪律）。
 */
import { avToBv } from './bvid.mjs'

const BASE = 'https://api.bilibili.com/x/msgfeed/'

/** 拼 query：build/mobi_app 两个固定参数先放，其余追加。 */
const qs = (extra = {}) => new URLSearchParams({ build: '0', mobi_app: 'web', ...extra }).toString()

/** aid → bv：转不了给空串，别把整条通知搞没（跟 vendor _bvid_of 同态度）。 */
function bvidOf(aid) {
  try {
    return aid ? String(avToBv(Number(aid))) : ''
  } catch {
    return ''
  }
}

/** 与 vendor _norm_feed 同形的归一：谁、在哪个视频、说了什么、要回哪一条。 */
export function normFeed(kind, data) {
  const items = Array.isArray(data?.items) ? data.items : []
  const out = []
  for (const it of items) {
    try {
      const user = it?.user || {}
      const inner = it?.item || {}
      const bid = Number(inner.business_id || 0)
      const subject = inner.subject_id || 0
      out.push({
        kind,
        id: it?.id,
        mid: user.mid,
        nickname: String(user.nickname || '').trim(),
        business_id: bid,
        bvid: bid === 1 ? bvidOf(subject) : '',
        aid: bid === 1 ? subject : 0,
        title: String(inner.title || '').trim(),
        content: String(inner.source_content || '').trim(),
        // 要回哪一条：source_id = 对方发的那条（parent），root_id = 楼层根（root）
        rpid: inner.source_id || 0,
        root: inner.root_id || 0,
        at: it?.at_time || it?.reply_time || 0,
      })
    } catch {
      continue
    }
  }
  return out
}

/** 未读计数：只留 11 个数字字段（at/chat/coin/danmu/favorite/like/recv_like/recv_reply/reply/sys_msg/up）。 */
export function unreadShape(data) {
  const out = {}
  for (const k of ['at', 'chat', 'coin', 'danmu', 'favorite', 'like', 'recv_like', 'recv_reply', 'reply', 'sys_msg', 'up']) {
    out[k] = Number(data?.[k] ?? 0)
  }
  return out
}

/**
 * makeMsgfeed —— 工厂：拿注入进来的 getJson/readCred 返回三格直连函数。
 *   unread()                      → {ok:true, ...11 字段}（对齐 bili_inbox 原形状）
 *   replies(limit=20)             → {ok:true, items:[normFeed('reply')]}  （最多 50）
 *   atme(limit=15, includeLikes)  → {ok:true, items:[normFeed('at')], likes: 原始 data}
 */
export function makeMsgfeed({ getJson, readCred = () => null } = {}) {
  const fetchFeed = (path, extra, timeoutMs = 12000) => {
    const url = `${BASE}${path}?${qs(extra)}`
    return getJson(url, readCred(), timeoutMs)
  }

  return {
    async unread() {
      const r = await fetchFeed('unread', {})
      if (!r.ok) return r
      return { ok: true, ...unreadShape(r.data) }
    },

    async replies(limit = 20) {
      const ps = Math.min(50, Math.max(1, Number(limit) || 20))
      const r = await fetchFeed('reply', { type: '1', pn: '1', ps: String(ps) })
      if (!r.ok) return r
      return { ok: true, items: normFeed('reply', r.data) }
    },

    async atme(limit = 15, includeLikes = false) {
      const ps = Math.min(50, Math.max(1, Number(limit) || 15))
      const [atRes, likeRes] = await Promise.all([
        fetchFeed('at', { pn: '1', ps: String(ps) }),
        fetchFeed('like', { pn: '1', ps: String(ps) }),
      ])
      if (!atRes.ok && !likeRes.ok) return atRes
      const out = { ok: true }
      if (atRes.ok) out.items = normFeed('at', atRes.data)
      else out.at_error = atRes.why
      if (likeRes.ok) {
        const likes = likeRes.data
        if (Array.isArray(likes)) {
          out.likesTotal = likes.length
          out.likes = includeLikes ? likes : likes.slice(0, 3)
          if (!includeLikes && likes.length > 3) out.likesOmitted = '只给了前 3 条；要全部就传 includeLikes:true'
        } else {
          // 原始 data：{latest:{items,last_view_at}, total:{cursor,items}} —— 跟 vendor get_likes 同形
          out.likes = likes
        }
      } else out.likes_error = likeRes.why
      return out
    },
  }
}
