// lib/diagnose.mjs —— 诊断三件套：环境自检 / 能力缺口 / 一键诊断（2026-12-11 大肥鱼施工单·矩阵 §5.3 diagnose 行）
// ============================================================================
// 病根：环境问题（没 python、没 ffmpeg、数据目录不可写、凭据没扫码）只在
// op 真失败时才暴露，而且报错藏在某一次调用的 message 里——主人看到的是
// 「接口返回错误代码 -400」，看不到根因。
//
// 三件套原则：
//   1. **离线可跑**——全部结论来自本地命令探测与文件系统，不发任何网络请求；
//   2. **凭据只报「有没有」**——快照里只有布尔与原因短语，一个字段都不泄值；
//   3. spawn 探测可注入（spawnImpl），测试不用真跑 python/ffmpeg。
//
// pond 的 diagnose（index.js:1612）是 cordis patch 层诊断，语义不同；
// 本模块按能力覆盖矩阵 §5.3 的口径实现：python / ffmpeg / 凭据 / 数据目录。
// ============================================================================

import { existsSync, mkdirSync, writeFileSync, unlinkSync, statSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const WIN = process.platform === 'win32'
const EXE = (n) => (WIN ? `${n}.exe` : n)

/** 探测一个可执行文件能否成功运行。spawnImpl 可注入测试；真实现延迟 import。 */
async function probeBin(bin, args, spawnImpl) {
  try {
    if (spawnImpl) return await spawnImpl(bin, args)
    const { spawnSync } = await import('node:child_process')
    const r = spawnSync(bin, args, { timeout: 8000, encoding: 'utf8' })
    return r.status === 0
  } catch {
    return false
  }
}

/** 凭据体检：只回答「有没有一份可用的凭证」，绝不携带任何值。 */
export function checkCred(credFile) {
  try {
    if (!credFile || typeof credFile !== 'string' || !existsSync(credFile)) {
      return { ok: false, hasCred: false, reason: '凭证文件不存在（还没扫码登录）' }
    }
    const size = statSync(credFile).size
    if (!size) return { ok: false, hasCred: false, reason: '凭证文件是空的' }
    // 解析只做形状判断，解析结果不出这个函数——快照里不会有任何字段值。
    let j
    try {
      j = JSON.parse(readFileSync(credFile, 'utf8'))
    } catch {
      return { ok: false, hasCred: false, reason: '凭证文件不是合法 JSON（可能写坏了）' }
    }
    const hasCookie = !!(j && (j.SESSDATA || j.bili_jct || j.cookieString))
    if (!hasCookie) return { ok: false, hasCred: false, reason: '凭证文件存在但没有登录字段（SESSDATA/bili_jct 缺失）' }
    return { ok: true, hasCred: true, reason: `凭证可用（${Math.max(1, Math.round(size / 1024))}KB）` }
  } catch (e) {
    return { ok: false, hasCred: false, reason: `凭证体检失败：${e?.message ?? '未知'}` }
  }
}

/**
 * 数据目录可写性：真实写一个探针文件再删掉（mkdir+write+unlink 全过才算可写）。
 * 顺带报目录里的条目数（主人想确认「东西都在」时用）。
 */
export function checkDirWritable(dataDir) {
  try {
    if (!dataDir || typeof dataDir !== 'string') return { ok: false, writable: false, reason: '数据目录未配置' }
    mkdirSync(dataDir, { recursive: true })
    const probe = join(dataDir, `.diag-probe-${Date.now()}`)
    writeFileSync(probe, 'probe', 'utf8')
    unlinkSync(probe)
    const entries = readdirSync(dataDir).length
    return { ok: true, writable: true, path: dataDir, reason: '可写', entries }
  } catch (e) {
    return { ok: false, writable: false, reason: `不可写：${e?.code ?? e?.message ?? '未知'}` }
  }
}

/**
 * 诊断工厂。deps 可注入：spawnImpl（bin 探测）、readRuns（联动 lib/errlog）。
 */
export function makeDiagnose({ dataDir, credFile, spawnImpl = null, readRuns = null, bins = null } = {}) {
  const PY = bins?.python ?? (WIN ? 'python' : 'python3')
  const FF = bins?.ffmpeg ?? EXE('ffmpeg')

  /** 环境自检：python / ffmpeg / 凭据 / 数据目录。离线全跑。 */
  async function selfcheck() {
    const [pythonOk, ffmpegOk] = await Promise.all([
      probeBin(PY, ['--version'], spawnImpl),
      probeBin(FF, ['-version'], spawnImpl),
    ])
    const cred = checkCred(credFile)
    const dir = checkDirWritable(dataDir)
    return {
      when: new Date().toISOString(),
      python: { ok: pythonOk, hint: pythonOk ? '可用' : '没找到 python——ASR/OCR/下载器全瘫' },
      ffmpeg: { ok: ffmpegOk, hint: ffmpegOk ? '可用' : '没找到 ffmpeg——本地抽帧/音频提取不可用（雪碧图回落仍可用）' },
      cred,
      dataDir: dir,
    }
  }

  /** 能力缺口报告：只列 ok=false 的项与修复提示。 */
  async function gaps() {
    const s = await selfcheck()
    const out = []
    if (!s.python.ok) out.push({ name: 'python', hint: s.python.hint, fix: '安装 Python 3.10+ 并确保在 PATH；或走安装通道' })
    if (!s.ffmpeg.ok) out.push({ name: 'ffmpeg', hint: s.ffmpeg.hint, fix: '安装 ffmpeg 并确保在 PATH（没有它 bili_watch 本地抽帧降级为雪碧图）' })
    if (!s.cred.ok) out.push({ name: 'credential', hint: s.cred.reason, fix: '用 bili_login 扫码登录一次' })
    if (!s.dataDir.ok) out.push({ name: 'dataDir', hint: s.dataDir.reason, fix: '检查 config.dataDir 指向的目录权限' })
    return out
  }

  /** 一键诊断：自检 + 缺口 + 最近调用记录。全部 await Promise 包裹可注入。 */
  async function diagnose() {
    const env = await selfcheck()
    const gapList = await gaps()
    let runs = []
    try {
      if (readRuns) runs = (await readRuns(5)) ?? []
    } catch { runs = [] }
    return { when: new Date().toISOString(), env, gaps: gapList, runs }
  }

  return { selfcheck, gaps, diagnose }
}
