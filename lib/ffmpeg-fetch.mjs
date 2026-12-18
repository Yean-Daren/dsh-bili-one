/**
 * 自带 ffmpeg 安装（矩阵 :196）：缺 ffmpeg 时一键下载官方静态构建。
 *
 * 吸收自 dsh-bili-eyes `src/ffmpeg-fetch.js`：来源是 npm 上的 @ffmpeg-installer/<平台> 与
 * @ffprobe-installer/<平台>（把官方静态构建打成 tgz），先走 npmmirror，不通再走 npmjs。
 * 按 npm 元数据里的 sha512 校验，解压到 $DSH_HOME/tools/ffmpeg/bin —— 正好是
 * lib/watch.mjs `findFfmpegDir()` 的第二候选路径，装完无需重启即可被抽帧/分镜/scdet 找到。
 * 不用 ffmpeg-static：它靠安装脚本下载，DSH 的 pnpm 默认不跑安装脚本。
 *
 * 本模块只做「下载 + 校验 + 解包 + 落地 + 版本自检」，不碰业务逻辑；
 * fetchImpl / versionOf / dir / platform 都可注入，测试离线跑。
 */
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { runExecFileSync } from './exec.mjs'

export const REGISTRIES = ['https://registry.npmmirror.com', 'https://registry.npmjs.org']
export const PLATFORMS = new Set([
  'win32-x64', 'win32-ia32', 'darwin-x64', 'darwin-arm64',
  'linux-x64', 'linux-ia32', 'linux-arm64', 'linux-arm',
])
export const MAX_BYTES = 150 * 1024 * 1024

const exeName = (name, platform) => name + (platform === 'win32' ? '.exe' : '')

/** $DSH_HOME/tools/ffmpeg/bin（与 watch.mjs findFfmpegDir 第二候选一致）。 */
export function toolsBinDir({ dshHome = process.env.DSH_HOME || join(homedir(), '.dsh') } = {}) {
  return join(dshHome, 'tools', 'ffmpeg', 'bin')
}

/** 已装好的可执行文件路径，没有返回 null。 */
export function localBin(name, { dir = toolsBinDir(), platform = process.platform } = {}) {
  const p = join(dir, exeName(name, platform))
  return existsSync(p) ? p : null
}

/** 读 tar（ustar / GNU 长文件名都行），返回 [{name, data}]。只认普通文件。 */
export function untar(buf) {
  const out = []
  let off = 0
  let longName = null
  while (off + 512 <= buf.length) {
    const head = buf.subarray(off, off + 512)
    if (head.every((b) => b === 0)) break
    const str = (a, b) => head.subarray(a, b).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(str(124, 136).trim() || '0', 8)
    const type = String.fromCharCode(head[156] || 48)
    const prefix = str(345, 500)
    let name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100))
    longName = null
    const data = buf.subarray(off + 512, off + 512 + size)
    if (type === 'L') longName = data.toString('utf8').replace(/\0.*$/s, '')
    else if (type === '0' || type === '\0') out.push({ name, data: Buffer.from(data) })
    off += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

/** npm 的 integrity（sha512-base64）对不对。 */
export function integrityOk(buf, integrity) {
  const m = /^sha512-(.+)$/.exec(String(integrity ?? '').trim().split(/\s+/)[0])
  if (!m) return false
  return crypto.createHash('sha512').update(buf).digest('base64') === m[1]
}

export function parseVersion(text) {
  const m = /version (\S+)/.exec(String(text ?? ''))
  return m ? m[1] : '?'
}

function defaultVersionOf(file) {
  const out = runExecFileSync(file, ['-version'], { timeout: 15_000, windowsHide: true, encoding: 'utf8' })
  return parseVersion(out)
}

/**
 * 造一个安装器。state() 返回 { running, phase, error, done, dir }；install() 立即返回当前状态，
 * 后台异步下载（同一次运行只启一个，重复调用返回同一状态）。
 */
export function createFfmpegInstaller(opts = {}) {
  const {
    dir = toolsBinDir(),
    platform = process.platform,
    arch = process.arch,
    registries = REGISTRIES,
    fetchImpl = (...a) => fetch(...a),
    versionOf = defaultVersionOf,
    timeoutMs = 300_000,
    maxBytes = MAX_BYTES,
  } = opts

  let state = { running: false, phase: '', error: '', done: null }
  const snapshot = () => ({ ...state, dir })

  async function fetchBuf(url, ms) {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(ms) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const len = Number(r.headers?.get?.('content-length')) || 0
    if (len > maxBytes) throw new Error('文件太大')
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > maxBytes) throw new Error('文件太大')
    return buf
  }

  async function fetchOne(pkg, name, onPhase) {
    const errors = []
    for (const reg of registries) {
      try {
        onPhase(`查 ${pkg}（${new URL(reg).host}）`)
        const meta = JSON.parse((await fetchBuf(`${reg}/${pkg.replace('/', '%2f')}`, 20_000)).toString('utf8'))
        const version = meta['dist-tags']?.latest
        const dist = meta.versions?.[version]?.dist
        if (!dist?.tarball || !dist?.integrity) throw new Error('元数据里没有下载地址或校验值')
        onPhase(`下载 ${pkg}@${version}（${dist.size ? `${(dist.size / 1048576).toFixed(0)} MB` : '大小未知'}）`)
        const tgz = await fetchBuf(dist.tarball, timeoutMs)
        if (!integrityOk(tgz, dist.integrity)) throw new Error('sha512 校验不通过')
        const entry = untar(zlib.gunzipSync(tgz)).find((e) => e.name.split('/').pop() === exeName(name, platform))
        if (!entry) throw new Error(`包里没有 ${exeName(name, platform)}`)
        mkdirSync(dir, { recursive: true })
        const file = join(dir, exeName(name, platform))
        const tmp = `${file}.${process.pid}.tmp`
        writeFileSync(tmp, entry.data, { mode: 0o755 })
        renameSync(tmp, file)
        return { file, version, registry: reg }
      } catch (e) {
        let host = '?'
        try { host = new URL(reg).host } catch {}
        errors.push(`${host}：${e.message}`)
      }
    }
    throw new Error(`${pkg} 下载失败（${errors.join('；')}）`)
  }

  function install() {
    if (state.running) return snapshot()
    const plat = `${platform}-${arch}`
    if (!PLATFORMS.has(plat)) {
      state = { running: false, phase: '', error: `没有 ${plat} 平台的现成包，请自己装 ffmpeg`, done: null }
      return snapshot()
    }
    state = { running: true, phase: '准备', error: '', done: null }
    const onPhase = (p) => { state.phase = p }
    ;(async () => {
      const a = await fetchOne(`@ffmpeg-installer/${plat}`, 'ffmpeg', onPhase)
      const b = await fetchOne(`@ffprobe-installer/${plat}`, 'ffprobe', onPhase)
      onPhase('检查能不能运行')
      const [va, vb] = [await versionOf(a.file), await versionOf(b.file)]
      state = { running: false, phase: '', error: '', done: { ffmpeg: va, ffprobe: vb, at: Date.now(), dir } }
    })().catch((e) => {
      state = { running: false, phase: '', error: String((e && e.message) || e), done: null }
    })
    return snapshot()
  }

  return { state: snapshot, install }
}

/** 模块级默认安装器（index.js 的路由用它，状态全局共享）。 */
const shared = createFfmpegInstaller()
export const ffmpegInstallState = shared.state
export const installFfmpeg = shared.install
