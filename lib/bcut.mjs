// ══════ 必剪 AI 字幕（BCUT rubick-interface）══════
// 无 CC 字幕视频的兜底：把音频流 URL 交给 B 站必剪匿名转写接口，轮询到 state=4 后解析 utterances。
// 参考 L-Chris/bilibili-mcp 与 dsh-bilibili/lib/extractor.js:535-620 的实测端点：
//   POST {BASE}/task                JSON { resource: audioUrl, model_id: "8" }
//   GET  {BASE}/task/result?model_id=8&task_id=...   data.state: 3=失败 4=完成
//   完成时 data.result 是 JSON 字符串：{ utterances: [{ start_time, end_time, transcript }] }（毫秒 → 秒）
// 只做「提交 + 轮询 + 解析」，下载/落盘/缓存交给调用方；本模块不碰磁盘。

const BASE = 'https://member.bilibili.com/x/bcut/rubick-interface'
export const BCUT_MODEL_ID = '8'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 把 state=4 的 data.result（JSON 字符串或已解析对象）拆成 {text, segments}。
 *  utterances 里 start_time/end_time 单位是毫秒（实测），转秒并保留 2 位小数；
 *  解析不了就返回空段而不是抛错——调用方据此判空失败。 */
export function parseBcutResult(raw) {
  let obj = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return { text: '', segments: [] } }
  }
  if (!obj || typeof obj !== 'object') return { text: '', segments: [] }
  const us = Array.isArray(obj.utterances) ? obj.utterances : []
  const segments = []
  for (const u of us) {
    const text = String(u?.transcript ?? u?.text ?? '').trim()
    if (!text) continue
    const start = Number(u?.start_time ?? u?.start ?? 0) / 1000
    const end = Number(u?.end_time ?? u?.end ?? 0) / 1000
    segments.push({
      start: Number.isFinite(start) ? Math.round(start * 100) / 100 : 0,
      end: Number.isFinite(end) ? Math.round(end * 100) / 100 : 0,
      text,
    })
  }
  return { text: segments.map((s) => s.text).join(''), segments }
}

/**
 * 提交音频 URL 并轮询必剪转写。
 * @param {string} audioUrl 可公开访问的音频流地址（dash baseUrl，带 expire 签名）
 * @param {{fetchImpl?:Function, pollMs?:number, maxPolls?:number, timeoutMs?:number}} opts
 * @returns {Promise<{ok:boolean, source?:'bcut-asr', language?:string, text?:string, segments?:Array, n?:number, model?:string, taskId?:string, why?:string}>}
 */
export async function bcutTranscribe(audioUrl, opts = {}) {
  const f = opts.fetchImpl || fetch
  const pollMs = Number(opts.pollMs) > 0 ? Number(opts.pollMs) : 2000
  const maxPolls = Number(opts.maxPolls) > 0 ? Number(opts.maxPolls) : 30
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 120_000
  const url = String(audioUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) return { ok: false, why: `audioUrl 无效：${url ? url.slice(0, 60) : '(空)'}` }

  let taskId = ''
  try {
    const cr = await f(`${BASE}/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ resource: url, model_id: BCUT_MODEL_ID }),
    })
    const cj = await cr.json().catch(() => null)
    if (!cj || Number(cj.code) !== 0 || !cj.data?.task_id) {
      return { ok: false, why: `必剪建任务失败 ${cj ? `code=${cj.code} ${cj.message || ''}` : '响应不是 JSON'}`.trim() }
    }
    taskId = String(cj.data.task_id)
  } catch (e) {
    return { ok: false, why: `必剪建任务请求异常：${String(e?.message ?? e).slice(0, 200)}` }
  }

  const deadline = Date.now() + timeoutMs
  for (let i = 0; i < maxPolls; i++) {
    if (Date.now() > deadline) break
    await sleep(pollMs)
    let gj = null
    try {
      const gr = await f(`${BASE}/task/result?model_id=${BCUT_MODEL_ID}&task_id=${encodeURIComponent(taskId)}`, {
        headers: { 'User-Agent': UA },
      })
      gj = await gr.json().catch(() => null)
    } catch (e) {
      return { ok: false, why: `必剪查询请求异常：${String(e?.message ?? e).slice(0, 200)}`, taskId }
    }
    if (!gj) return { ok: false, why: '必剪查询响应不是 JSON', taskId }
    if (Number(gj.code) !== 0) return { ok: false, why: `必剪查询失败 code=${gj.code} ${gj.message || ''}`.trim(), taskId }
    const d = gj.data || {}
    const state = Number(d.state)
    if (state === 3) return { ok: false, why: `必剪转写失败：${d.remark || 'state=3（无 remark）'}`, taskId }
    if (state === 4) {
      const parsed = parseBcutResult(d.result)
      if (!parsed.segments.length) return { ok: false, why: '必剪返回空结果（utterances 为空）', taskId }
      return {
        ok: true, source: 'bcut-asr', language: 'zh',
        text: parsed.text, segments: parsed.segments, n: parsed.segments.length,
        model: `bcut-${BCUT_MODEL_ID}`, taskId,
      }
    }
    // state 1/2：排队/转写中，继续等
  }
  return { ok: false, why: `必剪未完成（${maxPolls} 次轮询 / ${timeoutMs}ms 内 state 未到 4）`, taskId }
}
