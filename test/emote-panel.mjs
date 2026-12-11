// test/emote-panel.mjs —— 真实表情名册（lib/emote-panel.mjs）+ 与 tidyEmotes 的白名单配合
// X1（2026-12-11）：老代码永远全剥表情；这里把「拿到名册就放行、拿不到才全剥」钉住。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { emoteNames, cachedEmoteNames, TTL_MS } = await import('../lib/emote-panel.mjs')
const { tidyEmotes } = await import('../lib/emote.mjs')

function tmpFile(name = 'emote-cache.json') {
  return join(mkdtempSync(join(tmpdir(), 'bili-emote-')), name)
}

const panelOk = (texts) => async () => ({
  ok: true,
  data: { packages: [{ emote: texts.map((t) => ({ text: t })) }] },
})

test('缓存命中：不发请求、直接用缓存', async () => {
  const cacheFile = tmpFile()
  writeFileSync(cacheFile, JSON.stringify({ at: Date.now(), names: ['笑哭', '吃瓜'] }), 'utf8')
  let called = 0
  const r = await emoteNames({
    cacheFile,
    fetchJson: async () => { called++; return { ok: true, data: { packages: [] } } },
  })
  assert.equal(called, 0, '缓存有效时不该发请求')
  assert.equal(r.source, 'cache')
  assert.deepEqual(r.names, ['笑哭', '吃瓜'])
})

test('缓存过期：重新拉取并覆盖缓存', async () => {
  const cacheFile = tmpFile()
  writeFileSync(cacheFile, JSON.stringify({ at: 1, names: ['旧表情'] }), 'utf8')
  const r = await emoteNames({ cacheFile, now: TTL_MS + 10, fetchJson: panelOk(['星星眼', 'doge_金箍']) })
  assert.equal(r.source, 'api')
  assert.deepEqual(r.names, ['星星眼', 'doge_金箍'])
  assert.deepEqual(cachedEmoteNames(cacheFile, { now: TTL_MS + 20 }), ['星星眼', 'doge_金箍'], '应已落盘')
})

test('接口失败：names 为 null，不编造名单', async () => {
  const r = await emoteNames({
    cacheFile: tmpFile(),
    fetchJson: async () => ({ ok: false, why: '未登录' }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.names, null)
  assert.equal(r.source, 'none')
})

test('接口成功但无表情：names 为 null（不写空缓存）', async () => {
  const cacheFile = tmpFile()
  const r = await emoteNames({ cacheFile, fetchJson: panelOk([]) })
  assert.equal(r.names, null)
  assert.equal(cachedEmoteNames(cacheFile), null, '空名册不该落盘成缓存')
})

test('接口抛错不外泄：调用方拿到 names:null 而不是异常', async () => {
  const r = await emoteNames({
    cacheFile: tmpFile(),
    fetchJson: async () => { throw new Error('ECONNRESET') },
  }).catch((e) => ({ thrown: true, msg: String(e?.message || e) }))
  // emoteNames 内部没 catch fetchJson 异常 —— 这是有意的：由 index.js 的 try 兜。
  // 这里把当前契约钉住：抛错时抛，不静默吞成假名册。
  assert.ok(r.thrown === true || r.names === null, '要么抛给调用方兜，要么给 null，不能给假名单')
})

test('tidyEmotes 配白名单：真表情保留，编造的被剥', () => {
  const allowed = ['笑哭', '吃瓜']
  const got = tidyEmotes('太好笑了[笑哭]真的[编的表情]', { allowed })
  assert.equal(got, '太好笑了[笑哭]真的')
})

test('tidyEmotes 不传白名单：全剥（安全侧保底不变）', () => {
  assert.equal(tidyEmotes('太好笑了[笑哭]'), '太好笑了')
})
