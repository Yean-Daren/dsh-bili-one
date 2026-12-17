/**
 * UID → 昵称解析（市面横向对照：dsh-bili-pond 的 resolve-user）。
 *
 * 评论 @ 只认**昵称文本**，拿到对方 UID 后先解析成昵称最稳。
 * 走的还是 lib/wbi.mjs 的 reader.user（/x/space/wbi/acc/info，wbi 签名 + cookie）。
 *
 * 这里不碰网络细节：userImpl 由调用方注入，测试换成假的。
 */

/** UID 归一：纯数字（1–20 位、不为 0）→ 字符串；不合格 → 空串。
 *  一律字符串，长 UID 过 Number 会丢精度（见 lib/id.mjs）。 */
export function normUid(v) {
  if (v === null || v === undefined) return ''
  const s = String(v).trim()
  if (!/^\d{1,20}$/.test(s)) return ''
  if (/^0+$/.test(s)) return ''
  return s
}

/** @param {{ user: (mid: string, cred: object) => Promise<{ok: boolean, data?: any, why?: string}> }} deps */
export function createUserLookup({ user }) {
  return {
    /**
     * @param {string|number} uid
     * @param {object} cred 流量账号凭证（wbi 签名 + cookie 要用）
     * @returns {Promise<{ok: true, uid: string, name: string, level: number|undefined, sign: string, face: string}
     *                 | {ok: false, why: string}>}
     */
    async resolve(uid, cred) {
      const id = normUid(uid)
      if (!id) return { ok: false, why: 'uid 要是纯数字（B 站 UID）' }
      if (!cred) return { ok: false, why: '没带凭证（wbi 接口要 cookie）' }
      let r
      try {
        r = await user(id, cred)
      } catch (e) {
        return { ok: false, why: `解析昵称失败：${e?.message ?? e}` }
      }
      if (!r?.ok) return { ok: false, why: r?.why || '解析昵称失败' }
      const d = r.data || {}
      const name = String(d.name ?? d.uname ?? '').trim()
      if (!name) return { ok: false, why: '解析不到昵称（UID 可能不存在）' }
      const face = d.face ? (String(d.face).startsWith('//') ? `https:${d.face}` : String(d.face)) : ''
      return {
        ok: true,
        uid: asIdOr(id, d.mid),
        name,
        level: d.level,
        sign: typeof d.sign === 'string' ? d.sign.slice(0, 80) : '',
        face,
      }
    },
  }
}

function asIdOr(fallback, v) {
  if (v === null || v === undefined) return fallback
  const s = String(v).trim()
  return s || fallback
}
