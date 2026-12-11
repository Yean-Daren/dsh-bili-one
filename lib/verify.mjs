// runVerify —— 写操作落库回读核验（施工单 P0-3 ②，参考 dsh-bili-pond/index.js:1570/3139「写操作做完回读一次」语义）。
// 目标：把「说成功了但其实没成」挡掉。当前只接 bili_reply 的**新评论**路径：
//   为什么只接新评论（选型理由，大肥鱼施工单要求给出）：新评论是最高频写操作（scan 链每轮可能触发），
//   且 /x/v2/reply 主列表直接可查、与 bili_check 的 comment 路共用同一套多路回读；
//   楼中楼（rpid>0）的内容不在主列表里，自动回读需要额外楼层接口（/reply/reply），
//   收益/复杂度不成比 —— 楼中楼核对走 bili_check 手动（模型可主动调）。
// 依赖全注入：call（MCP 路）、commentsDirect（直连路）、reader.video（拿 aid）、sleep（重试间隔）。
import { asId } from './id.mjs' // 回读比对按字符串比：Number 化会让长 rpid 静默变成另一个 ID
import { commentsDirect } from './bili.mjs'

const txtOf = (it) => String(it?.content?.message ?? it?.content ?? '')

function pickList(r) {
  const root = r?.data ?? r
  return root?.replies ?? root?.list ?? []
}

export function makeVerify({ call, cred, reader, sleep = (ms) => new Promise((r2) => setTimeout(r2, ms)), sleepMs = 600, tries = 3 } = {}) {
  // lookup 一次：MCP 优先（与 bili_check 同款多路），MCP 空返回/报错再走直连。
  async function lookup({ bvid }) {
    let r = null
    try {
      r = await call('bili_comments', { bvid, num: 50 })
    } catch { r = null }
    if (!r || r.error || r.message) {
      try {
        const vi = await reader.video(bvid, cred())
        if (vi?.ok && vi?.data?.aid) {
          const cr = await commentsDirect(bvid, cred(), { ps: 50 })
          if (cr?.ok) r = { data: cr.data, via: 'api' }
        }
      } catch { r = null }
    }
    if (!r) return null
    return pickList(r)
  }

  /**
   * @param {{bvid:string, text:string, rpid?:number}} w 发出去的内容
   * @returns {{ok:boolean, found:boolean, via?:string, rpid?:number, matched?:string, tries:number, why?:string}}
   */
  async function runVerify(w) {
    const bvid = String(w?.bvid ?? '').trim()
    const text = String(w?.text ?? '').trim()
    const wantRpid = asId(w?.rpid)
    if (!bvid || !text) return { ok: false, found: false, tries: 0, why: '缺 bvid 或 text，没法核' }
    const needle = text.slice(0, 20)
    let lastWhy = ''
    for (let i = 1; i <= tries; i++) {
      let list = null
      try { list = await lookup({ bvid }) } catch (e) { list = null; lastWhy = String(e?.message || e) }
      if (Array.isArray(list) && list.length) {
        const hit = wantRpid
          ? list.find((it) => asId(it?.rpid) === wantRpid)
          : list.find((it) => txtOf(it).includes(needle))
        if (hit) {
          return { ok: true, found: true, via: wantRpid ? 'rpid' : 'text', rpid: asId(hit.rpid) || undefined, matched: txtOf(hit).slice(0, 40), tries: i }
        }
        lastWhy = `第 ${i} 次回读列表 ${list.length} 条，未见命中`
      } else if (Array.isArray(list)) {
        lastWhy = `第 ${i} 次回读列表为空`
      }
      if (i < tries) { try { await sleep(sleepMs) } catch { /* 注入失败就硬等下一轮 */ } }
    }
    return { ok: false, found: false, tries, why: lastWhy || '回读失败' }
  }

  return { runVerify }
}
