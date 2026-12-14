/**
 * lib/relation.mjs —— 关注链直连（只读）：关注列表 / 粉丝列表
 * ============================================================================
 * 两条接口都要 wbi 签名 + cookie：
 *   GET /x/relation/followings?vmid=&pn=&ps=&order=desc&order_type=attention
 *   GET /x/relation/fans?vmid=&pn=&ps=&order=desc&order_type=attention&gaia_source=main_web
 * 实测 2026-12-14 带 cookie 本机 code 0，list 里字段：mid/uname/face/sign/attribute/mtime/
 * official_verify/vip；total 在响应里（跟列表同级）。
 *
 * 只读，不动账号。关注/取关（POST /x/relation/modify）没接 —— 写操作要 reason 护栏。
 * ============================================================================
 */

/** 把一条关系用户压成 8 个字段（列表 20 条原始 ~ 20KB 压到 < 4KB） */
export function slimRelationUser(u) {
  return {
    mid: String(u?.mid ?? ''),
    uname: String(u?.uname ?? ''),
    sign: String(u?.sign ?? '').slice(0, 80),
    face: String(u?.face ?? '').replace(/^\/\//, 'https://'),
    official: u?.official_verify?.desc || u?.official?.title || '',
    vip: Number(u?.vip?.vipType ?? 0) || 0,
    attribute: Number(u?.attribute ?? 0) || 0,
    mtime: Number(u?.mtime ?? 0) || 0,
  }
}

/** 列表壳：{ total, pn, ps, items } —— 空数据不炸 */
export function slimRelationList(data, { pn = 1, ps = 20 } = {}) {
  const list = Array.isArray(data?.list) ? data.list : []
  return {
    total: Number(data?.total ?? list.length) || 0,
    pn: Number(pn) || 1,
    ps: Number(ps) || 20,
    items: list.map(slimRelationUser),
  }
}

/** 工厂：注入 api（lib/wbi.mjs 的 createApi 实例） */
export function makeRelation({ api } = {}) {
  async function list(cred, { vmid, kind = 'following', pn = 1, ps = 20 } = {}) {
    if (!api?.get) return { ok: false, why: 'relation: 没注入 api' }
    if (!cred) return { ok: false, why: '没有登录凭证（先扫码登录）' }
    const who = String(vmid ?? cred.dedeuserid ?? '').trim()
    if (!/^\d+$/.test(who)) return { ok: false, why: '缺 vmid（本人 mid 或别人 mid）' }
    const fans = kind === 'fans'
    const path = fans ? '/x/relation/fans' : '/x/relation/followings'
    const params = { vmid: who, pn: Math.max(1, Number(pn) || 1), ps: Math.min(50, Math.max(1, Number(ps) || 20)), order: 'desc', order_type: 'attention' }
    if (fans) params.gaia_source = 'main_web'
    try {
      const d = await api.get(path, params, cred, { signed: true })
      return { ok: true, kind: fans ? 'fans' : 'following', vmid: who, ...slimRelationList(d, { pn: params.pn, ps: params.ps }) }
    } catch (e) {
      return { ok: false, why: `关注/粉丝列表直连失败：${e?.message ?? e}` }
    }
  }
  return { list }
}
