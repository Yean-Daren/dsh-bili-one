// 缓存三笔账（§5.2 ⑩）：视频缓存 / 帧缓存 / ASR 文本缓存，各占多少盘、旧到什么时候。
//
// 为什么要这块面板：三处缓存都是「悄悄长大」的 —— 视频是几百 MB 的 mp4，帧是抽一张落一张，
// ASR 是每条视频一个 txt。没有面板就只能靠 `du` 手摸，而 du 在 Windows 上慢到不能放进工具调用。
// 这里一次 stat 一遍，只报数不删文件（清理是另一件事，不在本模块职责内）。
//
// 口径（写死，别在调用处另算）：
//   files   该目录下符合 filter 的文件数（不递归，三处都是平铺）
//   bytes   这些文件的字节和
//   legacy  frame 专有：不符合 v2 键形态的旧帧（isLegacyFrameName 为真），只统计不清理
//   locks   frame 专有：残留的 .lock-* 跨进程锁文件数（>0 说明有进程没释放，值得看一眼）
//   newest/oldest  按 mtime，取最新/最旧
import { join } from 'node:path'

const human = (n) => {
  if (!Number.isFinite(n) || n < 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

const timeText = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return null
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return null
  }
}

/**
 * @param {object} o
 * @param {object} o.fs       需要 readdirSync / statSync / existsSync
 * @param {object} o.dirs     { video, frame, asr }
 * @param {(name:string)=>boolean} [o.isLegacyFrameName]  frame 笔账的 legacy 判定，通常传 frame-cache 的导出
 * @param {()=>number} [o.clock]
 */
export function makeCacheAudit({ fs, dirs, isLegacyFrameName = null, clock = () => Date.now() }) {
  const nowMs = () => {
    try {
      return clock()
    } catch {
      return Date.now()
    }
  }

  // 单目录统计。任何异常（目录不存在、权限、坏链接）都降级成「空账」，绝不让面板抛出去。
  function scan(dir, { match = null, countLegacy = false, countLocks = false } = {}) {
    const acc = {
      dir: dir || '',
      exists: false,
      files: 0,
      bytes: 0,
      bytesText: '0 B',
      legacy: countLegacy ? 0 : undefined,
      locks: countLocks ? 0 : undefined,
      newestAt: null,
      oldestAt: null,
      newest: null,
      oldest: null,
    }
    if (!dir) return acc
    try {
      acc.exists = Boolean(fs.existsSync(dir))
    } catch {
      return acc
    }
    if (!acc.exists) return acc

    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      return acc
    }

    let newest = 0
    let oldest = 0
    for (const name of names) {
      const isLock = countLocks && /^\.lock-/.test(name)
      if (isLock) {
        acc.locks += 1
        continue
      }
      if (countLegacy && isLegacyFrameName && isLegacyFrameName(name)) acc.legacy += 1
      if (match && !match(name)) continue

      const full = join(dir, name)
      let st = null
      try {
        st = fs.statSync(full)
      } catch {
        continue // 正被别的进程删掉、坏链接：跳过，不中断整轮统计
      }
      if (!st) continue
      if (typeof st.isFile === 'function' && !st.isFile()) continue // 子目录不算（三处缓存都是平铺，防手滑塞进来）
      acc.files += 1
      acc.bytes += st.size | 0
      const m = st.mtimeMs || 0
      if (m > 0) {
        if (!newest || m > newest) newest = m
        if (!oldest || m < oldest) oldest = m
      }
    }

    acc.bytesText = human(acc.bytes)
    acc.newestAt = newest || null
    acc.oldestAt = oldest || null
    acc.newest = timeText(acc.newestAt)
    acc.oldest = timeText(acc.oldestAt)
    return acc
  }

  const isMedia = (n) => /\.(mp4|mkv|flv|m4s|webm|mp3|m4a)$/i.test(n)
  const isImage = (n) => /\.(png|jpe?g|webp)$/i.test(n)
  const isText = (n) => /\.(txt|json|srt|vtt)$/i.test(n)

  function report() {
    const video = scan(dirs?.video, { match: isMedia })
    const frame = scan(dirs?.frame, { match: isImage, countLegacy: true, countLocks: true })
    const asr = scan(dirs?.asr, { match: isText })

    const totalBytes = (video.bytes | 0) + (frame.bytes | 0) + (asr.bytes | 0)
    const ledger = { video, frame, asr }

    // 一行话，给 bili_status 直接念给人听
    const parts = [
      `视频 ${video.files} 个 / ${video.bytesText}`,
      `帧 ${frame.files} 张 / ${frame.bytesText}${frame.legacy ? `（旧键 ${frame.legacy}）` : ''}`,
      `ASR ${asr.files} 份 / ${asr.bytesText}`,
    ]

    return {
      ledger,
      totalBytes,
      totalText: human(totalBytes),
      summary: `${parts.join('，')}；合计 ${human(totalBytes)}`,
      at: timeText(nowMs()),
      // 有残留锁 = 有进程没释放；有旧键帧 = 该清理但没清。两者都不算错，只提示。
      warnings: [
        ...(frame.locks ? [`帧缓存有 ${frame.locks} 个残留锁文件`] : []),
        ...(frame.legacy ? [`帧缓存有 ${frame.legacy} 张旧键帧（不再命中，可清）`] : []),
      ],
    }
  }

  return { report, scan }
}
