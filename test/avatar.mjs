/**
 * test/avatar.mjs —— 桌宠头像（矩阵 :231）：预设 / 上传 / 重置 / 角标 / 接线
 * node --test test/avatar.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  AVATAR_PRESETS, DEFAULT_AVATAR_PRESET, AVATAR_CUSTOM_FILE, AVATAR_MAX_BYTES,
  parseAvatarDataUrl, clampBadge, badgeLabel, makeAvatarStore,
} from '../lib/avatar.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS = join(ROOT, 'assets')
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'avatar-'))
  const store = makeAvatarStore({ assetsDir: ASSETS, dir, now: () => 1700000000000 })
  return { dir, store, clean: () => rmSync(dir, { recursive: true, force: true }) }
}
const b64 = (buf) => buf.toString('base64')
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([16, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(16)])

test('五个内置预设 + 默认 sleep', () => {
  assert.deepEqual(Object.keys(AVATAR_PRESETS).sort(), ['explore', 'other', 'sleep', 'tv', 'walk'])
  assert.equal(DEFAULT_AVATAR_PRESET, 'sleep')
  for (const p of Object.values(AVATAR_PRESETS)) assert.ok(existsSync(join(ASSETS, p.file)), p.file)
})

test('parseAvatarDataUrl：png / jpeg / webp 魔数校验与 mime', () => {
  const p = parseAvatarDataUrl('data:image/png;base64,' + b64(PNG))
  assert.equal(p.mime, 'image/png')
  assert.equal(p.buf.length, PNG.length)
  assert.equal(parseAvatarDataUrl('data:image/jpeg;base64,' + b64(JPG)).mime, 'image/jpeg')
  assert.equal(parseAvatarDataUrl('data:image/webp;base64,' + b64(WEBP)).mime, 'image/webp')
})

test('parseAvatarDataUrl：非 data URL 拒绝', () => {
  assert.throws(() => parseAvatarDataUrl('https://example.com/a.png'), /只认 png \/ jpeg \/ webp 的 base64/)
  assert.throws(() => parseAvatarDataUrl(''), /只认 png \/ jpeg \/ webp 的 base64/)
})

test('parseAvatarDataUrl：声明 png 实际 jpeg 拒', () => {
  assert.throws(() => parseAvatarDataUrl('data:image/png;base64,' + b64(JPG)), /图片内容与声明格式对不上/)
})

test('parseAvatarDataUrl：超过 3MB 拒', () => {
  const big = Buffer.concat([PNG, Buffer.alloc(AVATAR_MAX_BYTES)])
  assert.throws(() => parseAvatarDataUrl('data:image/png;base64,' + b64(big)), /图太大了（上限 3 MB）/)
})

test('clampBadge / badgeLabel：0 不显示、99 封顶 99+', () => {
  assert.equal(clampBadge(-3), 0)
  assert.equal(clampBadge('abc'), 0)
  assert.equal(clampBadge(150), 99)
  assert.equal(badgeLabel(0), '')
  assert.equal(badgeLabel(5), '5')
  assert.equal(badgeLabel(99), '99+')
  assert.equal(badgeLabel(1000), '99+')
})

test('store：默认预设 sleep，presets 列表齐', () => {
  const { store, clean } = tmp()
  try {
    const i = store.info()
    assert.equal(i.preset, 'sleep')
    assert.equal(i.presetLabel, '睡觉')
    assert.equal(i.hasCustom, false)
    assert.equal(i.presets.length, 5)
    const f = store.currentFile()
    assert.equal(f.custom, false)
    assert.ok(f.path.endsWith('av-sleep.png'))
  } finally { clean() }
})

test('store：setPreset 切换 + 非法预设抛', () => {
  const { store, clean } = tmp()
  try {
    store.setPreset('tv')
    assert.equal(store.info().preset, 'tv')
    assert.equal(store.info().presetLabel, '看电视')
    assert.throws(() => store.setPreset('nope'), /没有这个预设：nope/)
  } finally { clean() }
})

test('store：upload 存自定义图、info 与 currentFile 跟上', () => {
  const { dir, store, clean } = tmp()
  try {
    store.upload('data:image/png;base64,' + b64(PNG))
    const i = store.info()
    assert.equal(i.preset, 'custom')
    assert.equal(i.presetLabel, '自定义')
    assert.equal(i.hasCustom, true)
    assert.equal(i.uploadAt, 1700000000000)
    const f = store.currentFile()
    assert.equal(f.custom, true)
    assert.equal(f.path, join(dir, AVATAR_CUSTOM_FILE))
    assert.deepEqual(readFileSync(f.path), PNG)
  } finally { clean() }
})

test('store：选回内置预设会删掉上传图', () => {
  const { dir, store, clean } = tmp()
  try {
    store.upload('data:image/png;base64,' + b64(PNG))
    store.setPreset('walk')
    assert.equal(store.info().hasCustom, false)
    assert.equal(existsSync(join(dir, AVATAR_CUSTOM_FILE)), false)
    assert.equal(store.info().preset, 'walk')
  } finally { clean() }
})

test('store：reset 删上传图回默认 sleep', () => {
  const { dir, store, clean } = tmp()
  try {
    store.upload('data:image/png;base64,' + b64(PNG))
    store.reset()
    assert.equal(store.info().preset, 'sleep')
    assert.equal(store.info().hasCustom, false)
    assert.equal(existsSync(join(dir, AVATAR_CUSTOM_FILE)), false)
  } finally { clean() }
})

test('store：avatar.json 坏了回默认，不抛', () => {
  const { dir, store, clean } = tmp()
  try {
    writeFileSync(join(dir, 'avatar.json'), '{not json', 'utf8')
    const i = store.info()
    assert.equal(i.preset, 'sleep')
  } finally { clean() }
})

test('接线：index.js 真挂了路由与 dispatch（读源码钉死）', () => {
  const s = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(s, /import \{ makeAvatarStore, clampBadge \} from '\.\/lib\/avatar\.mjs'/)
  assert.match(s, /const avatarStore = makeAvatarStore\(\{ assetsDir: join\(HERE, 'assets'\), dir: paths\.dir \}\)/)
  assert.match(s, /'GET \/avatar\/info': route\('GET', '\/avatar\/info'/)
  assert.match(s, /'POST \/avatar\/preset': route\('POST', '\/avatar\/preset'/)
  assert.match(s, /'POST \/avatar\/reset': route\('POST', '\/avatar\/reset'/)
  assert.match(s, /req\.method === 'GET' && sub === '\/avatar'\) return avatarImage\(res\)/)
  assert.match(s, /req\.method === 'POST' && sub === '\/avatar'\) return avatarUpload\(req, res\)/)
  assert.match(s, /readBody\(req, 6 \* 1024 \* 1024\)/)
  assert.match(s, /function avatarBadge\(\) \{\s*\n\s*try \{ const r = laterStore\.list\(\); return clampBadge/)
})

test('接线：client.js 设置页真挂了头像（图 / 预设按钮 / 上传 / 重置 / 角标）', () => {
  const c = readFileSync(join(ROOT, 'client.js'), 'utf8')
  assert.match(c, /api\("GET", "\/avatar\/info"\)/)
  assert.match(c, /"GET", "\/avatar\/info"/)
  assert.match(c, /\/api\/bili-one\/avatar\?v=/)
  assert.match(c, /api\("POST", "\/avatar\/preset", \{ name: p\.name \}\)/)
  assert.match(c, /api\("POST", "\/avatar", \{ dataUrl: String\(fr\.result \|\| ""\) \}\)/)
  assert.match(c, /api\("POST", "\/avatar\/reset"\)/)
  assert.match(c, /bo-pet-badge/)
  assert.match(c, /3 \* 1024 \* 1024/)
})
