/**
 * lib/ai-summary.mjs —— B 站官方「AI 视频总结」
 * ============================================================================
 * 为什么值得单独做一个能力：**省 token 最直接的一刀**。
 *
 * 现在的做法是「拿字幕全文 → 塞进模型上下文」（一篇 20 分钟视频 8k~20k 字），
 * 而这个接口给的是官方已经压好的结构化摘要（summary + 分段大纲），
 * 几百字就够模型判断「这条视频讲什么、值不值得细看」。
 *
 * ## 实测踩到的坑（2026-12-11 记，别丢）
 *
 * 1. **光有 bvid+cid+up_mid 会返回 `-504 服务调用超时`** —— 那不是超时，
 *    是缺浏览器指纹参数被风控挡了。带上
 *    `web_location / dm_img_list / dm_img_str / dm_img_inter` 才 `code: 0`。
 *    四个参数里缺 `web_location` 单独试也是 -504，说明整套指纹是一起要的。
 * 2. 只传 `cid` 会 `-400`：bvid 与 up_mid 也是必需。
 * 3. `dm_img_str` 是 base64，解开是 UA 里那段 `WebGL 1.0 (OpenGL ES 2.0 Chromium)`。
 *    值本身不重要（服务端只校验「像浏览器」），格式必须对。
 * 4. 有的视频官方没生成总结 → 也会拿 -504 或 `model_result` 空。
 *    这两种都当「没有总结」处理，**不要**回退去抓字幕（那是调用方的事）。
 *
 * ## 为什么只做「读」，不做「生成」
 *
 * 这个总结是 B 站自己算的，我们既不能触发它生成，也不能改它。
 * 所以这里只做三件事：取、归一化、明确告诉调用方「没取到是因为什么」。
 * ============================================================================
 */

/** 浏览器指纹兜底。`dm_img_str` 解开就是这段 UA —— 服务端只校验格式，不校验真假 */
export const FINGERPRINT = {
  web_location: '333.999',
  dm_img_list: '[]',
  dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
  dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
}

/** 这些码的含义与「调用方该不该重试」分开说，别让调用方猜 */
const CODE_HINT = {
  '-504': '官方还没为这条视频生成 AI 总结（或缺指纹参数被风控挡，两者返回同一个码）',
  '-400': '参数不全：bvid、cid、up_mid 三个都要给',
  '-404': '视频不存在或已删除',
  '-412': '被风控，稍后再试',
  '-403': '访问权限不足',
}

/**
 * 归一化 outline。
 * B 站给的是 `[{ type, title, part_outline: [{ timestamp, content }] }]`，
 * 字段名不一致的历史版本里出现过 `partOutlne`（拼写 bug），所以两边都认。
 */
export function normalizeOutline(outline) {
  if (!Array.isArray(outline)) return []
  return outline
    .map((seg) => {
      const parts = seg?.part_outline ?? seg?.partOutlne ?? []
      return {
        title: String(seg?.title ?? '').trim(),
        parts: (Array.isArray(parts) ? parts : [])
          .map((p) => ({
            at: Number(p?.timestamp ?? 0),
            text: String(p?.content ?? '').trim(),
          }))
          .filter((p) => p.text),
      }
    })
    .filter((s) => s.title || s.parts.length)
}

/**
 * 取一条视频的官方 AI 总结。
 *
 * @param {string} bvid
 * @param {{cid?: number|string, upMid?: number|string, cred?: object, api: object}} o
 * @returns {Promise<{ok:true, summary:string, outline:Array, result_type:number}
 *                 | {ok:false, code:string, why:string, hint:string, retryable:boolean}>}
 */
export async function aiSummary(bvid, o = {}) {
  const id = String(bvid ?? '').trim()
  if (!/^BV[0-9A-Za-z]{10}$/.test(id)) {
    return { ok: false, code: 'BAD_BVID', why: `不是合法的 BV 号：${id || '(空)'}`, hint: 'BV 号形如 BV1xx411c7mD', retryable: false }
  }
  const cid = o.cid
  const upMid = o.upMid
  if (cid == null || upMid == null) {
    return {
      ok: false,
      code: 'NEED_CID',
      why: '这个接口要 cid 和 up_mid，光有 bvid 不够',
      hint: '先调 bili_info / bili_debrief 拿 pages[0].cid 与 owner.mid，再传进来',
      retryable: false,
    }
  }

  let raw
  try {
    raw = await o.api.get('/x/web-interface/view/conclusion/get', {
      bvid: id,
      cid,
      up_mid: upMid,
      ...FINGERPRINT,
    }, o.cred)
  } catch (e) {
    const msg = String(e?.message || e)
    const m = /code=(-?\d+)/.exec(msg)
    const code = m ? m[1] : 'NETWORK'
    return {
      ok: false,
      code,
      why: msg,
      hint: CODE_HINT[code] ?? '请求失败，稍后重试；连续失败说明接口变了',
      retryable: code === '-412' || code === 'NETWORK',
    }
  }

  const mr = raw?.model_result
  const summary = String(mr?.summary ?? '').trim()
  if (!summary) {
    return {
      ok: false,
      code: '-504',
      why: '官方没为这条视频生成 AI 总结',
      hint: CODE_HINT['-504'],
      retryable: false,
    }
  }
  return {
    ok: true,
    summary,
    outline: normalizeOutline(mr?.outline),
    result_type: Number(mr?.result_type ?? 0),
  }
}
