/**
 * lib/avatar.mjs —— 桌宠头像（矩阵 :231）
 * ============================================================================
 * 吸收自 dsh-bili-jar index.js:933-986 / AVATAR_PRESETS：
 *   · 5 个内置预设（assets/av-*.png|gif）
 *   · 上传自定义图（png / jpeg / webp 的 base64 data URL，≤ 3 MB）
 *   · 待看角标（badge：pending 数 → 0 不显示，≥ 99 显示 "99+"）
 *
 * 存储：<dir>/avatar.json 记当前预设 + 上传时间；<dir>/avatar-custom.png 存上传图。
 * 选内置预设时删上传图（否则它永远盖住预设）；删除上传图回到内置默认。
 * 只落盘，不碰网络、不依赖宿主。
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'

export const AVATAR_PRESETS = {
  sleep: { file: 'av-sleep.png', label: '睡觉' },
  tv: { file: 'av-tv.png', label: '看电视' },
  explore: { file: 'av-explore.png', label: '探险' },
  other: { file: 'av-other.png', label: '哦鲸鲸' },
  walk: { file: 'av-walk.gif', label: '走路' },
}
export const DEFAULT_AVATAR_PRESET = 'sleep'
export const AVATAR_CUSTOM_FILE = 'avatar-custom.png'
export const AVATAR_MAX_BYTES = 3 * 1024 * 1024
export const AVATAR_MAX_BADGE = 99

const MIME = { '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

/** data URL → { buf, mime }；格式声明与内容魔数对不上直接拒（别让任意字节落盘当图片） */
export function parseAvatarDataUrl(dataUrl) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''))
  if (!m) throw new Error('只认 png / jpeg / webp 的 base64')
  const buf = Buffer.from(m[2], 'base64')
  if (!buf.length) throw new Error('base64 解不开')
  if (buf.length > AVATAR_MAX_BYTES) throw new Error('图太大了（上限 3 MB）')
  const kind = m[1] === 'png' ? 'png' : m[1] === 'webp' ? 'webp' : 'jpeg'
  const looksPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  const looksJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  const looksWebp =
    buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP'
  const ok = (kind === 'png' && looksPng) || (kind === 'jpeg' && looksJpeg) || (kind === 'webp' && looksWebp)
  if (!ok) throw new Error('图片内容与声明格式对不上')
  return { buf, mime: kind === 'jpeg' ? 'image/jpeg' : MIME['.' + kind] }
}

/** 角标数字：负数/非数 → 0；≥99 封顶（显示成 99+） */
export function clampBadge(n) {
  const v = Math.trunc(Number(n))
  if (!Number.isFinite(v) || v < 0) return 0
  return Math.min(v, AVATAR_MAX_BADGE)
}

/** 角标文案：0 → 空串（不显示）；99 → "99+"；其余原样 */
export function badgeLabel(n) {
  const v = clampBadge(n)
  if (v <= 0) return ''
  return v >= AVATAR_MAX_BADGE ? `${AVATAR_MAX_BADGE}+` : String(v)
}

export function makeAvatarStore({ assetsDir, dir, now = () => Date.now() } = {}) {
  const stateFile = join(dir, 'avatar.json')
  const customFile = join(dir, AVATAR_CUSTOM_FILE)

  function readState() {
    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'))
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const preset = typeof raw.preset === 'string' ? raw.preset : ''
        return {
          preset: preset === 'custom' || AVATAR_PRESETS[preset] ? preset : DEFAULT_AVATAR_PRESET,
          uploadAt: Number(raw.uploadAt) || 0,
        }
      }
    } catch {
      /* 文件不在或坏了：回默认 */
    }
    return { preset: DEFAULT_AVATAR_PRESET, uploadAt: 0 }
  }

  function writeState(s) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(stateFile, JSON.stringify(s), 'utf8')
  }

  function removeCustom() {
    try {
      if (existsSync(customFile)) unlinkSync(customFile)
    } catch {
      /* 删不掉不影响本次 */
    }
  }

  /** 当前生效的图：custom 且文件在 → 上传图；否则预设图；文件缺 → null */
  function currentFile() {
    const s = readState()
    if (s.preset === 'custom' && existsSync(customFile)) return { path: customFile, mime: 'image/png', custom: true }
    const p = AVATAR_PRESETS[s.preset] || AVATAR_PRESETS[DEFAULT_AVATAR_PRESET]
    const f = join(assetsDir, p.file)
    if (!existsSync(f)) return null
    return { path: f, mime: MIME[extname(p.file).toLowerCase()] || 'image/png', custom: false }
  }

  function info() {
    const s = readState()
    const cur = s.preset === 'custom' && !existsSync(customFile) ? DEFAULT_AVATAR_PRESET : s.preset
    return {
      ok: true,
      preset: cur,
      presetLabel: cur === 'custom' ? '自定义' : (AVATAR_PRESETS[cur] || AVATAR_PRESETS[DEFAULT_AVATAR_PRESET]).label,
      hasCustom: existsSync(customFile),
      uploadAt: s.uploadAt,
      presets: Object.entries(AVATAR_PRESETS).map(([name, p]) => ({ name, label: p.label })),
    }
  }

  function setPreset(name) {
    const key = String(name ?? '')
    if (!AVATAR_PRESETS[key]) throw new Error(`没有这个预设：${key}`)
    writeState({ preset: key, uploadAt: 0 })
    removeCustom()
    return info()
  }

  function upload(dataUrl) {
    const { buf } = parseAvatarDataUrl(dataUrl)
    mkdirSync(dir, { recursive: true })
    writeFileSync(customFile, buf)
    writeState({ preset: 'custom', uploadAt: now() })
    return info()
  }

  /** 删除上传图并回到默认预设 */
  function reset() {
    removeCustom()
    writeState({ preset: DEFAULT_AVATAR_PRESET, uploadAt: 0 })
    return info()
  }

  return { info, setPreset, upload, reset, currentFile, readState }
}
