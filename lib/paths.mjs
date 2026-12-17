/**
 * lib/paths.mjs —— 所有落盘位置，一处定义
 * ============================================================================
 * 老插件的病根之一：数据散在五个目录（bili-whale / bili-duty / apartment/bili /
 * surfcore/bili / 家目录散文件）。这里只留一棵树：
 *
 *   <dataDir>/
 *     config.json            设置（唯一一份）
 *     bili_credential.json   凭证（唯一一份，MCP 认这四个字段）
 *     qrcode_login.png       最近一次扫码图
 *     seen.md                看过/推过的去重水位
 *     out/<YYYY-MM-DD>.md    每轮报告
 *     diary.md               公开日记（自己看不发的那种在这里也记）
 *     diary-private.md       私密日记
 *     profile.json           兴趣画像（从 surfcore 搬来的结构）
 *     state.json             调度运行态（今日额度、上次跑的时间）
 * ============================================================================
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

const HOME = process.env.USERPROFILE || process.env.HOME || homedir()

/** 默认数据根：~/.dsh/bili-one —— 可用 config.dataDir 或 BILI_ONE_HOME 覆盖 */
export function resolveDataDir(configured) {
  // ⚠️ 宿主传进来的 config 里 dataDir 可能是对象（Schemastery 的空默认值），
  //    直接 `configured ||` 会让对象穿过去、下面 join() 立刻 ERR_INVALID_ARG_TYPE。
  const c = typeof configured === 'string' ? configured.trim() : ''
  return c || process.env.BILI_ONE_HOME || join(HOME, '.dsh', 'bili-one')
}

export function createPaths(dataDir) {
  const dir = resolveDataDir(dataDir)
  const p = {
    dir,
    config: join(dir, 'config.json'),
    credential: join(dir, 'bili_credential.json'),
    credentials: join(dir, 'credentials'),
    qrcodePng: join(dir, 'qrcode_login.png'),
    qrcodeDiag: join(dir, 'qrcode-diag.log'),
    seen: join(dir, 'seen.md'),
    seenJson: join(dir, 'seen.json'),
    out: join(dir, 'out'),
    diary: join(dir, 'diary.md'),
    diaryPrivate: join(dir, 'diary-private.md'),
    profile: join(dir, 'profile.json'),
    state: join(dir, 'state.json'),
    stateMd: join(dir, 'STATE.md'),
    log: join(dir, 'plugin.log'),
    // R23-1（大肥鱼施工单 2026-12-10）：写回授权文件归口 paths 单点定义，
    // index.js:1913 改引 paths.grant ——「所有落盘位置一处定义」不再有两处真相。
    grant: join(dir, 'bili-write-grant.json'),
  }
  return p
}

export function ensureDirs(p) {
  mkdirSync(p.dir, { recursive: true })
  mkdirSync(p.out, { recursive: true })
  mkdirSync(p.credentials, { recursive: true })
}
