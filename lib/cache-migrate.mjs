/**
 * lib/cache-migrate.mjs —— 缓存目录迁移（施工单③ 2026-12-11，参考 dsh-bili-watch/lib/cache-path.mjs）
 * ============================================================================
 * 病根：媒体缓存落在 dataDir 下的 media/，dataDir 默认 join(HOME,'.dsh','bili-one')
 * 含用户名；换机器/换用户名（或用户改 config.dataDir）后，旧根还在旧地方，
 * media/BVxxx.mp4 找不回来。
 *
 * 迁移语义（对齐 watch 底模三条铁律）：
 *   1. 迁移前先验证旧目录确实是我们的——判据：media 子目录存在、里面有 BV*
 *      命名的文件（本插件唯一命名习惯）、且没有 foreign 痕迹。判不出来就拒绝，
 *      绝不把别人的目录搬走。
 *   2. 失败要能退回——拷贝先写 dst 的 .bo-tmp 半成品，写完整才 rename 成正式名；
 *      rename/copy 中途失败只清掉半成品，旧文件原地不动（源文件在确认 dst 完整
 *      之前永远不删）。
 *   3. 新根写 CACHE_MARK 标记（幂等），标记里带 version/createdAt/from，
 *      供 isOurCacheDir 二次判定与人工核对；旧目录原样保留不删（只说不做的
 *      提示交给调用方，与 watch 的「旧缓存提示只说不做」一致）。
 *
 * 纯参数注入（fs/now 全部可换），测试不碰真磁盘用户数据。
 * ============================================================================
 */
import { join, dirname } from 'node:path'
import {
  existsSync, mkdirSync, readdirSync, readFileSync,
  copyFileSync, renameSync, rmSync, writeFileSync, statSync,
} from 'node:fs'

export const CACHE_MARK = 'bili-one-cache-mark.json'

/** BV 命名的媒体/元数据文件（media/ 下唯一会由本插件写入的名字形态）。 */
const BV_FILE_RE = /^BV[0-9A-Za-z]{10}\.(mp4|mkv|flv|m4s|webm|json)$/i

/**
 * 判一个目录「是不是我们家的缓存」。
 * 返回 { ours, kind, reason }：
 *   marked    —— 有 CACHE_MARK（最强证据）
 *   ours      —— 无标记，但里面有 BV* 文件（本插件命名习惯）
 *   empty     —— 空目录（搬过去当新根无害）
 *   absent    —— 目录不存在
 *   foreign   —— 有内容但没有 BV* 文件、也没有标记（别人的东西，拒绝搬）
 *   unreadable —— stat/readdir 失败（权限等），保守当 foreign 处理
 */
export function isOurCacheDir(dir, fs = {
  existsSync, readdirSync, readFileSync, statSync,
}) {
  let entries = null
  try {
    if (!fs.existsSync(dir)) return { ours: true, kind: 'absent', reason: '目录不存在，无需验证' }
    entries = fs.readdirSync(dir)
  } catch (e) {
    return { ours: false, kind: 'unreadable', reason: String(e?.message || e) }
  }
  const markPath = join(dir, CACHE_MARK)
  if (fs.existsSync(markPath)) {
    try {
      const mark = JSON.parse(fs.readFileSync(markPath, 'utf8'))
      return { ours: true, kind: 'marked', reason: '有迁移标记', mark }
    } catch { /* 标记坏了按未标记继续判 */ }
  }
  if (entries.length === 0) return { ours: true, kind: 'empty', reason: '空目录' }
  // 判据：根目录直接有 BV* 文件，或 media/ 子目录里有（本插件的实际落盘形态是 media/BVxxx.mp4）。
  const rootBv = entries.some((n) => BV_FILE_RE.test(n))
  const mediaBv = (() => {
    const mediaDir = join(dir, 'media')
    try {
      if (!fs.existsSync(mediaDir)) return false
      return fs.readdirSync(mediaDir).some((n) => BV_FILE_RE.test(n))
    } catch { return false }
  })()
  if (rootBv || mediaBv) {
    return { ours: true, kind: 'ours', reason: rootBv ? '根目录有 BV 命名文件' : 'media/ 有 BV 命名文件（本插件命名习惯）' }
  }
  return { ours: false, kind: 'foreign', reason: `有内容但无标记也无 BV 命名文件（${entries.length} 项）` }
}

function listMovable(oldMediaDir, fs) {
  let names = []
  try {
    names = fs.readdirSync(oldMediaDir)
  } catch {
    return []
  }
  return names.filter((n) => BV_FILE_RE.test(n))
}

/**
 * 搬一个文件：先写 dst 的半成品（.bo-tmp 后缀），写完整才 rename 成正式名。
 * 任一步失败：清掉半成品与残留 dst，抛错由上层记 anomaly——源文件始终原地不动。
 */
function moveOne(src, dst, fs) {
  const tmpDst = dst + '.bo-tmp'
  try {
    fs.copyFileSync(src, tmpDst)
    try {
      fs.renameSync(tmpDst, dst) // 同盘 rename，不产生第二份
    } catch {
      // rename 失败（极端：半成品所在卷与 dst 卷不同等）——半成品本身已在 dst 旁，
      // 此时 tmpDst 就是完整拷贝，直接把它改名兜底；仍失败则按失败处理。
      fs.renameSync(tmpDst, dst)
    }
  } catch (e) {
    try { fs.rmSync(tmpDst, { force: true }) } catch {}
    try { fs.rmSync(dst, { force: true }) } catch {}
    throw e
  }
}

/**
 * 缓存迁移主入口。oldDir 旧缓存根（含 media/），newDir 新缓存根（含 media/）。
 * 全程只新增不删除源文件；返回结构供调用方记日志：
 *   { moved, skipped, refused, anomalies: [{file, error}] }
 */
export function migrateLegacyCache({ oldDir, newDir, fs, now = () => new Date().toISOString() } = {}) {
  fs = fs || {
    existsSync, mkdirSync, readdirSync, readFileSync, copyFileSync,
    renameSync, rmSync, writeFileSync, statSync,
  }
  const res = { moved: 0, skipped: 0, refused: false, anomalies: [] }
  if (!oldDir || !newDir) return { ...res, anomalies: [{ file: '-', error: '缺 oldDir/newDir' }] }
  if (oldDir === newDir) return { ...res, skipped: 1, anomalies: [{ file: '-', error: '新旧根相同，无需迁移' }] }

  const oldMedia = join(oldDir, 'media')
  const newMedia = join(newDir, 'media')

  // ① 迁移前验证：旧目录确实是我们的。判不出来 → 整单拒绝，一个文件都不动。
  const verdict = isOurCacheDir(oldDir, fs)
  if (!verdict.ours) {
    return { ...res, refused: true, anomalies: [{ file: '-', error: `旧目录验证未通过（${verdict.kind}）：${verdict.reason}，拒绝迁移` }] }
  }
  if (verdict.kind === 'absent') return res

  const files = listMovable(oldMedia, fs)
  if (files.length === 0) return { ...res, skipped: 1, anomalies: [{ file: '-', error: '旧 media/ 无 BV 命名文件，无需迁移' }] }

  try { fs.mkdirSync(newMedia, { recursive: true }) } catch (e) {
    return { ...res, anomalies: [{ file: '-', error: `新 media/ 创建失败：${e?.message || e}` }] }
  }

  // ② 逐文件搬：半成品 + rename，失败清半成品记 anomaly 继续下一个（源文件不动）。
  for (const name of files) {
    const src = join(oldMedia, name)
    const dst = join(newMedia, name)
    try {
      if (fs.existsSync(dst)) { res.skipped++; continue } // 幂等：目标已存在不覆盖
      moveOne(src, dst, fs)
      res.moved++
    } catch (e) {
      res.skipped++
      res.anomalies.push({ file: name, error: String(e?.message || e) })
    }
  }

  // ③ 新根写标记（幂等，已有不覆盖）；旧目录原样保留——只说不做，提示给调用方。
  try {
    const markPath = join(newDir, CACHE_MARK)
    if (!fs.existsSync(markPath)) {
      fs.writeFileSync(markPath, JSON.stringify({
        version: 1, createdAt: now(), from: oldDir, moved: res.moved,
      }, null, 2), 'utf8')
    }
  } catch (e) {
    res.anomalies.push({ file: CACHE_MARK, error: String(e?.message || e) })
  }
  return res
}
