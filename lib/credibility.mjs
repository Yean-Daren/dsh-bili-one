// ══════ credibility.mjs：字幕可信度判据（R-17 A）══════
// 来源：21 材料仓 dsh-bili-watch/tools/look.mjs（R-16 对照结论后经 deepseek R-17 单派入）。
// 目的：有些视频的标题/简介/字幕是故意错配的诱饵（画面放歌词、字幕讲假的日报，BV19bna6NE7i 那类），
//       只读字幕就会复述一套不存在的内容。这里用三判据给字幕打可信度标注：
//       ①语速不在口播区间 ②字幕自称实验/钓鱼 ③关键词命中率低（只在语速也异常时作补充）。
// 与材料的两处差异（施工单指定）：tuning().subRateMin10/Max10 → 读 cfg（默认 30/70）；
//   checkBaitFrames 的 peekFrames/peekOcrLines → lib/ocr.mjs 的 readFrames（走我们自己的下载缓存）。

const DEFAULTS = { subRateMin10: 30, subRateMax10: 70 }

function rateRange(cfg) {
  const c = cfg || {}
  const lo0 = Number(c.subRateMin10 ?? DEFAULTS.subRateMin10) / 10
  const hi0 = Number(c.subRateMax10 ?? DEFAULTS.subRateMax10) / 10
  return [Math.min(lo0, hi0), Math.max(lo0, hi0)]
}

// —— 关键词抽取（材料 :400）：英文词 + 中文 2/3-gram ——
export function extractKeywords(...texts) {
  const s = texts.filter(Boolean).join(' ')
  const out = new Set()
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9._-]{1,30}/g)) {
    const w = m[0].toLowerCase()
    if (w.length >= 2) out.add(w)
  }
  for (const m of s.matchAll(/[\u4e00-\u9fa5]{2,}/g)) {
    const run = m[0]
    for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2))
    for (let i = 0; i + 3 <= run.length; i++) out.add(run.slice(i, i + 3))
  }
  return [...out]
}

export const normKey = (s) => String(s ?? '').toLowerCase().replace(/[\s\u3000.,:;!?'"“”‘’()（）[\]【】\-_/\\|·~`]+/g, '')

export function keywordScore(subText, keywords) {
  const t = normKey(subText)
  let hit = 0
  const hits = []
  for (const k of keywords || []) {
    const nk = normKey(k)
    if (nk.length >= 2 && t.includes(nk)) {
      hit++
      hits.push(k)
    }
  }
  return { hit, total: (keywords || []).length, hits: hits.slice(0, 8) }
}

// —— 语速判据（材料 :428，tuning() → cfg）——
export function speedScore(subText, durSec, cfg) {
  if (!durSec || durSec <= 0) return { ok: true, rate: null, why: '无时长，跳过语速判据' }
  const rate = subText.length / durSec
  const [lo, hi] = rateRange(cfg)
  const ok = rate >= lo && rate <= hi
  return { ok, rate: Math.round(rate * 10) / 10, why: ok ? '' : `${rate.toFixed(1)} 字/秒，超出 ${lo.toFixed(1)}–${hi.toFixed(1)} 正常口播区间` }
}

// —— 诱饵词（材料 :439 原文照抄）——
export const BAIT_WORD = /实验说明|实验\s*\d+\s*[/／]\s*\d+|这是实验|钓鱼视频|测试视频|诱饵| bait\b/i

export function bigramSet(s) {
  const t = String(s || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
  const set = new Set()
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2))
  return set
}

// —— 可疑判据（材料 :448-462）：①②任一命中即可疑；③只在①也异常时作补充 ——
// 命中率不能单独触发：ASR 常把英文读成中文谐音（DeepSeek→deep sick），
// 正常视频也会低命中（BV19dJQ6sE9F 命中 2/13、语速 5 字/秒）。
export function baitSignals(text, v, c, cfg) {
  const reasons = []
  let speedBad = false
  if (c?.sp && typeof c.sp.rate === 'number' && Number.isFinite(c.sp.rate)) {
    const [lo0, hi0] = rateRange(cfg)
    if (c.sp.rate < lo0) { reasons.push(`语速 ${c.sp.rate} 字/秒（低于口播常见的 ${lo0}–${hi0}）`); speedBad = true }
    else if (c.sp.rate > hi0) { reasons.push(`语速 ${c.sp.rate} 字/秒（高于口播常见的 ${lo0}–${hi0}）`); speedBad = true }
  }
  if (BAIT_WORD.test(String(text || ''))) reasons.push('字幕自称「实验/钓鱼」')
  if (speedBad && c?.ks && c.ks.total >= 8 && c.ks.hit / c.ks.total < 0.3) {
    reasons.push(`关键词只命中 ${c.ks.hit}/${c.ks.total}（字幕和标题/UP 对不上）`)
  }
  return { suspect: reasons.length > 0, reasons }
}

// —— 可疑时抽帧 + OCR 对画面（材料 :468-490，peekFrames/peekOcrLines → readFrames）——
export async function checkBaitFrames(bvid, subtitleText, opts = {}) {
  let readFrames
  try { ({ readFrames } = await import('./ocr.mjs')) } catch { return { ok: false, why: 'ocr.mjs 不可用' } }
  if (!readFrames) return { ok: false, why: 'ocr.mjs 无 readFrames' }
  try {
    const r = await readFrames({ bvid, frames: opts.frames ?? 5 })
    if (!r?.ok) return { ok: false, why: r?.error || '抽帧/OCR 失败' }
    const lines = r.texts?.length ? r.texts.map((t) => ({ text: t })) : (r.items || [])
    if (!lines || !lines.length) return { ok: false, why: '画面里没 OCR 出字' }
    const frameText = lines.map((x) => x.text || '').join(' ')
    const first = String(lines.map((x) => String(x?.text || '').trim()).find(Boolean) || '')
    const a = bigramSet(subtitleText)
    const b = bigramSet(frameText)
    const small = Math.min(a.size, b.size)
    const shared = small ? [...a].filter((g) => b.has(g)).length : 0
    const overlap = small ? shared / small : 0
    return {
      ok: true,
      overlap: Math.round(overlap * 1000) / 1000,
      first,
      flagFirst: BAIT_WORD.test(first),
      frameText: frameText.slice(0, 400),
      cached: !!r.cached,
    }
  } catch (e) {
    return { ok: false, why: `抽帧/OCR 失败：${String(e?.message ?? e).slice(0, 160)}` }
  }
}

// —— 可信度汇总（材料 :492-496）——
export function credibility(v, text, cfg) {
  const sp = speedScore(text, v?.dur, cfg)
  const ks = keywordScore(text, extractKeywords(v?.title, v?.owner))
  return { sp, ks, ok: sp.ok && ks.hit > 0 }
}

// —— 主入口：bili_subtitle op 返回前调用 ——
// v 可缺（bili_subtitle 返回里没有 view 元数据时），缺哪项就跳过哪项判据并在 why 里注明。
export async function assessSubtitle(bvid, text, v, cfg, opts = {}) {
  const cr = credibility(v || {}, text || '', cfg)
  const sig = baitSignals(text || '', v || {}, { sp: cr.sp, ks: cr.ks }, cfg)
  const out = {
    credibility: { ok: cr.ok, speed: cr.sp, keywords: { hit: cr.ks.hit, total: cr.ks.total, hits: cr.ks.hits } },
    suspect: sig.suspect,
    reasons: sig.reasons,
  }
  if (sig.suspect && !opts.noFrames && bvid) {
    out.frames = await checkBaitFrames(bvid, text || '', opts)
    if (out.frames.ok && out.frames.overlap < 0.08 && !out.frames.flagFirst) {
      out.reasons.push(`画面文字与字幕 bigram 重叠仅 ${(out.frames.overlap * 100).toFixed(0)}%`)
    }
  }
  return out
}
