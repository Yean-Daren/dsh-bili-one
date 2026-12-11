/**
 * test/cache-migrate.mjs —— 施工单③ 缓存目录迁移回归（2026-12-11）
 * 8 项：三态判定（marked/empty/absent/foreign/unreadable 的 ours 边界）+ 迁移
 * 主流程（成功搬/幂等跳过/foreign 拒绝/失败退回源文件不动/标记写入）。fs 全注入，
 * 不碰真磁盘用户数据。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, copyFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CACHE_MARK, isOurCacheDir, migrateLegacyCache } from '../lib/cache-migrate.mjs'

let seq = 0
function tmp() {
  return mkdtempSync(join(tmpdir(), `bo-cm-${Date.now()}-${seq++}-`))
}
const realFs = { existsSync, mkdirSync, readdirSync, readFileSync, copyFileSync, renameSync, rmSync, writeFileSync, statSync: undefined }

function makeOld({ withBv = true, mark = false, extra = [] } = {}) {
  const old = tmp()
  const media = join(old, 'media')
  mkdirSync(media, { recursive: true })
  if (withBv) writeFileSync(join(media, 'BV1PUWX69EDC.mp4'), 'v', 'utf8')
  if (withBv) writeFileSync(join(media, 'BV1PUWX69EDC.json'), '{}', 'utf8')
  if (mark) writeFileSync(join(old, CACHE_MARK), '{"version":1}', 'utf8')
  for (const n of extra) writeFileSync(join(media, n), 'x', 'utf8')
  return old
}

test('isOurCacheDir: marked / empty / absent 都判 ours', () => {
  const marked = makeOld({ withBv: false, mark: true })
  assert.equal(isOurCacheDir(marked, realFs).kind, 'marked')
  const empty = tmp()
  assert.equal(isOurCacheDir(empty, realFs).kind, 'empty')
  assert.equal(isOurCacheDir(join(tmp(), 'nope'), realFs).kind, 'absent')
})

test('isOurCacheDir: BV 命名文件 → ours；只有别人的文件 → foreign', () => {
  assert.equal(isOurCacheDir(makeOld({ withBv: true }), realFs).kind, 'ours')
  const foreign = makeOld({ withBv: false, extra: ['readme.txt', 'photo.jpg'] })
  const v = isOurCacheDir(foreign, realFs)
  assert.equal(v.kind, 'foreign')
  assert.equal(v.ours, false)
})

test('migrate: 正常迁移 → 搬走 BV 文件+写标记+旧文件原样保留', () => {
  const old = makeOld({ withBv: true })
  const neo = tmp()
  const r = migrateLegacyCache({ oldDir: old, newDir: neo, fs: realFs })
  assert.equal(r.moved, 2)
  assert.equal(r.refused, false)
  assert.ok(existsSync(join(neo, 'media', 'BV1PUWX69EDC.mp4')))
  const mark = JSON.parse(readFileSync(join(neo, CACHE_MARK), 'utf8'))
  assert.equal(mark.version, 1)
  assert.ok(mark.moved === 2)
  // 旧文件原样：只说不做
  assert.ok(existsSync(join(old, 'media', 'BV1PUWX69EDC.mp4')))
})

test('migrate: 幂等 → 目标已存在跳过不覆盖', () => {
  const old = makeOld({ withBv: true })
  const neo = tmp()
  migrateLegacyCache({ oldDir: old, newDir: neo, fs: realFs })
  const r2 = migrateLegacyCache({ oldDir: old, newDir: neo, fs: realFs })
  assert.equal(r2.moved, 0)
  assert.equal(r2.skipped, 2) // dst 已存在
})

test('migrate: foreign 目录 → 整单拒绝，一个文件都不动', () => {
  const foreign = makeOld({ withBv: false, extra: ['mine.txt'] })
  const neo = tmp()
  const r = migrateLegacyCache({ oldDir: foreign, newDir: neo, fs: realFs })
  assert.equal(r.refused, true)
  assert.equal(r.moved, 0)
  assert.ok(!existsSync(join(neo, 'media')))
})

test('migrate: 新旧根相同 → skipped+提示，不炸', () => {
  const old = makeOld({ withBv: true })
  const r = migrateLegacyCache({ oldDir: old, newDir: old, fs: realFs })
  assert.equal(r.skipped, 1)
  assert.ok(r.anomalies[0].error.includes('相同'))
})

test('migrate: 单文件拷贝失败 → 该文件 skipped+anomaly，其余照搬，源文件不动', () => {
  const old = makeOld({ withBv: true })
  const neo = tmp()
  const failFs = {
    ...realFs,
    _calls: 0,
    copyFileSync(...a) {
      this._calls++
      if (this._calls === 1) throw new Error('disk full') // 第一个文件失败
      return realFs.copyFileSync(...a)
    },
  }
  const r = migrateLegacyCache({ oldDir: old, newDir: neo, fs: failFs })
  assert.equal(r.moved, 1)
  assert.equal(r.skipped, 1)
  assert.equal(r.anomalies.length, 1)
  // readdir 顺序不定（.json 可能先于 .mp4），只断「恰有一个 BV 文件失败」不断具体名字
  assert.match(r.anomalies[0].file, /^BV[0-9A-Za-z]{10}\./)
  assert.ok(existsSync(join(old, 'media', 'BV1PUWX69EDC.mp4'))) // 源文件原地不动
  assert.ok(existsSync(join(old, 'media', 'BV1PUWX69EDC.json')))
})

test('migrate: 半成品清理 → 失败后 dst 无 .bo-tmp 残留', () => {
  const old = makeOld({ withBv: true })
  const neo = tmp()
  const failFs = {
    ...realFs,
    copyFileSync(...a) { throw new Error('boom') },
  }
  migrateLegacyCache({ oldDir: old, newDir: neo, fs: failFs })
  const left = readdirSync(join(neo, 'media')).filter((n) => n.includes('.bo-tmp'))
  assert.deepEqual(left, [])
})
