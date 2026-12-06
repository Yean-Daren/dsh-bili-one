// lib/ytdlp.mjs — 非 B 站链接的元数据/字幕（吸收自 dsh-bilibili-video-summary「任意 yt-dlp 站点」能力面）
// spawn 统一走 lib/exec.mjs（C227 边界守卫：子进程只准从那里起），不新增 op。
import { runExecFileSync } from './exec.mjs'

export function hasYtDlp() {
  try { runExecFileSync('yt-dlp', ['--version'], { timeout: 8000, windowsHide: true }); return true }
  catch { return false }
}

// url -> { ok, data:{title,duration,webpage_url} } | { ok:false, why }
export function fetchRemote(url) {
  if (!/^https?:\/\//.test(url)) return { ok: false, why: '不是 http(s) 链接' }
  if (!hasYtDlp()) return { ok: false, why: '非 B 站且未装 yt-dlp：无法读取该链接' }
  let meta
  try {
    const out = runExecFileSync('yt-dlp', ['--dump-single-json', '--no-warnings', url], { timeout: 60000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
    meta = JSON.parse(String(out))
  } catch (e) {
    return { ok: false, why: `yt-dlp 读取失败：${String(e?.message ?? e).slice(0, 200)}` }
  }
  const subs = !!(meta.subtitles && Object.keys(meta.subtitles).length) || !!(meta.automatic_captions && Object.keys(meta.automatic_captions).length)
  return { ok: true, data: { title: meta.title ?? '', duration: meta.duration ?? 0, webpage_url: meta.webpage_url ?? url, extractor: meta.extractor_key ?? '', has_subtitles: subs } }
}
