// 缓存三笔账（lib/cache-audit.mjs）单测：账要算对，异常要吞掉，产品要真接上。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync, utimesSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import fs from 'node:fs'
import { makeCacheAudit } from '../lib/cache-audit.mjs'
import { isLegacyFrameName } from '../lib/frame-cache.mjs'

const mk = () => mkdtempSync(join(tmpdir(), 'cache-audit-'))
const put = (dir, name, bytes) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), Buffer.alloc(bytes, 1))
}

function audit(dirs, opts = {}) {
  return makeCacheAudit({ fs, dirs, isLegacyFrameName, ...opts })
}

test('空目录/不存在的目录：三笔账都是 0，不抛', () => {
  const root = mk()
  try {
    const r = audit({
      video: join(root, 'no-media'),
      frame: join(root, 'no-frame'),
      asr: join(root, 'no-asr'),
    }).report()
    for (const k of ['video', 'frame', 'asr']) {
      assert.equal(r.ledger[k].exists, false, `${k} 不存在应为 exists:false`)
      assert.equal(r.ledger[k].files, 0)
      assert.equal(r.ledger[k].bytes, 0)
      assert.equal(r.ledger[k].newest, null)
      assert.equal(r.ledger[k].oldest, null)
    }
    assert.equal(r.totalBytes, 0)
    assert.equal(r.totalText, '0 B')
    assert.deepEqual(r.warnings, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('dirs 缺字段 / scan 传 undefined：降级成空账，不炸', () => {
  const r = makeCacheAudit({ fs }).report()
  assert.equal(r.ledger.video.files, 0)
  assert.equal(r.totalText, '0 B')
  // scan 单独调也不行炸
  const one = makeCacheAudit({ fs }).scan(undefined)
  assert.equal(one.exists, false)
  assert.equal(one.dir, '')
})

test('视频账只数媒体文件（mp4/mkv/m4a），txt 不算；字节求和', () => {
  const root = mk()
  try {
    const video = join(root, 'media')
    put(video, 'a.mp4', 1000)
    put(video, 'b.MKV', 2000)
    put(video, 'c.m4a', 500)
    put(video, 'note.txt', 999)
    put(video, 'cover.jpg', 999)
    const r = audit({ video }).report()
    assert.equal(r.ledger.video.exists, true)
    assert.equal(r.ledger.video.files, 3)
    assert.equal(r.ledger.video.bytes, 3500)
    assert.equal(r.ledger.video.bytesText, '3.4 KB')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ASR 账只认文本类（txt/json/srt/vtt）', () => {
  const root = mk()
  try {
    const asr = join(root, 'asr')
    put(asr, 'BV1.txt', 100)
    put(asr, 'BV2.json', 200)
    put(asr, 'x.srt', 300)
    put(asr, 'y.ass', 999)
    const r = audit({ asr }).report()
    assert.equal(r.ledger.asr.files, 3)
    assert.equal(r.ledger.asr.bytes, 600)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('帧账：数 png，legacy 单独计数，.lock-* 单独计数且不计入 files/bytes', () => {
  const root = mk()
  try {
    const frame = join(root, 'frames')
    put(frame, 'v2_BV1xxxxxxxxx_cid12_3.5.png', 400)
    put(frame, 'v2_BV1xxxxxxxxx_cid12_4.0.png', 400)
    put(frame, 'BV1Eqnb6AEsM-12.3.png', 700) // 旧键形态
    put(frame, '.lock-BV1Eqnb6AEsM', 0) // 跨进程锁
    put(frame, 'readme.md', 999) // 非媒体，不算
    const r = audit({ frame }).report()
    assert.equal(r.ledger.frame.files, 3, 'png 三张（含旧键）')
    assert.equal(r.ledger.frame.bytes, 1500)
    assert.equal(r.ledger.frame.legacy, 1, '只有裸 BVxxx 那张算 legacy')
    assert.equal(r.ledger.frame.locks, 1)
    assert.ok(r.warnings.some((w) => w.includes('1 个残留锁文件')))
    assert.ok(r.warnings.some((w) => w.includes('1 张旧键帧')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('isLegacyFrameName 与帧账口径一致：v2_ 前缀不算 legacy', () => {
  assert.equal(isLegacyFrameName('v2_BV1xxxxxxxxx_abc_1.0.png'), false)
  assert.equal(isLegacyFrameName('BV1xxxxxxxxx-1.0.png'), true)
  assert.equal(isLegacyFrameName('.lock-BV1xxxxxxxxx'), false, '锁文件不是媒体，本就不该算 legacy')
})

test('子目录不算进账（三处缓存都是平铺，防手滑建了子目录）', () => {
  const root = mk()
  try {
    const video = join(root, 'media')
    put(video, 'a.mp4', 100)
    mkdirSync(join(video, 'nested'), { recursive: true })
    writeFileSync(join(video, 'nested', 'b.mp4'), Buffer.alloc(5000, 1))
    const r = audit({ video }).report()
    assert.equal(r.ledger.video.files, 1, '子目录里的 mp4 不该被算进来')
    assert.equal(r.ledger.video.bytes, 100)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('newest/oldest 取真 mtime：先写的旧、后写的新', () => {
  const root = mk()
  try {
    const video = join(root, 'media')
    put(video, 'old.mp4', 10)
    const past = new Date(Date.now() - 86400_000)
    utimesSync(join(video, 'old.mp4'), past, past)
    put(video, 'new.mp4', 10)
    const r = audit({ video }).report()
    const oldMs = statSync(join(video, 'old.mp4')).mtimeMs
    const newMs = statSync(join(video, 'new.mp4')).mtimeMs
    assert.equal(r.ledger.video.oldestAt, oldMs)
    assert.equal(r.ledger.video.newestAt, newMs)
    assert.ok(r.ledger.video.newest && r.ledger.video.oldest)
    assert.notEqual(r.ledger.video.newest, r.ledger.video.oldest)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('坏链接 / 读不到的条目：跳过，整轮统计不中断', () => {
  const root = mk()
  try {
    const video = join(root, 'media')
    put(video, 'a.mp4', 100)
    put(video, 'b.mp4', 100)
    // 造一个指向不存在目标的符号链接（Windows 上要权限，失败就跳过这条断言）
    let ok = true
    try {
      symlinkSync(join(root, 'nope'), join(video, 'dead.mp4'))
    } catch {
      ok = false
    }
    const r = audit({ video }).report()
    assert.equal(r.ledger.video.exists, true)
    assert.ok(r.ledger.video.files >= 2, '至少两个真文件要在账上')
    if (ok) assert.equal(r.ledger.video.files, 2, '坏链接不该算进 files')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('summary 一行话：三笔都念出来，含合计', () => {
  const root = mk()
  try {
    put(join(root, 'media'), 'a.mp4', 1024)
    put(join(root, 'frames'), 'v2_BV1xxxxxxxxx_x_1.0.png', 1024)
    put(join(root, 'frames'), 'BV1xxxxxxxxx-1.0.png', 1024)
    put(join(root, 'asr'), 'BV1.txt', 1024)
    const r = audit({
      video: join(root, 'media'),
      frame: join(root, 'frames'),
      asr: join(root, 'asr'),
    }).report()
    assert.match(r.summary, /视频 1 个/)
    assert.match(r.summary, /帧 2 张/)
    assert.match(r.summary, /旧键 1/)
    assert.match(r.summary, /ASR 1 份/)
    assert.match(r.summary, /合计/)
    assert.equal(r.totalBytes, 4096)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('human 进位：B→KB→MB→GB', () => {
  const root = mk()
  try {
    const cases = [
      [512, '512 B'],
      [2048, '2.0 KB'],
      [3 * 1024 * 1024, '3.0 MB'],
    ]
    for (const [n, want] of cases) {
      const dir = join(root, `d${n}`)
      put(dir, 'a.mp4', n)
      const r = audit({ video: dir }).report()
      assert.equal(r.ledger.video.bytesText, want, `${n} 应为 ${want}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('接线：bili_status 返回体真的带 cache（不是只测库）', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'index.js'), 'utf8')
  assert.match(src, /import \{ makeCacheAudit \} from '\.\/lib\/cache-audit\.mjs'/, 'index.js 要 import makeCacheAudit')
  assert.match(src, /import \{ isLegacyFrameName \} from '\.\/lib\/frame-cache\.mjs'/, 'index.js 要 import isLegacyFrameName')
  assert.match(src, /const cacheAudit = makeCacheAudit\(\{/, '要建单例')
  assert.match(src, /cache: cacheAudit\.report\(\)/, 'bili_status 返回体要挂 cache 字段')
  // 三笔账的目录必须与 ocr/watch/asrCache 实际用的目录一致，别各写一套
  assert.match(src, /video: join\(DSH_HOME, 'bili-one', 'media'\)/)
  assert.match(src, /frame: process\.env\.DSH_FRAME_CACHE_DIR \|\| join\(DSH_HOME, 'bili-one', 'frames'\)/)
  assert.match(src, /asr: join\(CRED_BASE, 'cache', 'asr'\)/)
})
