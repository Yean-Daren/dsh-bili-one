import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBridgeCopy, gateToolCall, BRIDGE_PROTOCOL_VERSION } from '../lib/channel-gate.mjs'

const dir = mkdtempSync(join(tmpdir(), 'chgate-'))

test('t1 identical', () => {
  const v = join(dir, 'v.py'), c = join(dir, 'c.py')
  writeFileSync(v, 'hello')
  writeFileSync(c, 'hello')
  const r = syncBridgeCopy({ vendorPath: v, copyPath: c })
  assert.equal(r.action, 'identical'); assert.equal(r.synced, false)
})
test('t2 drifted-overwrite', () => {
  const v = join(dir, 'v2.py'), c = join(dir, 'c2.py')
  writeFileSync(v, 'version-2'); writeFileSync(c, 'stale-copy')
  const r = syncBridgeCopy({ vendorPath: v, copyPath: c })
  assert.equal(r.action, 'overwritten'); assert.equal(r.synced, true)
  assert.equal(readFileSync(c, 'utf8'), 'version-2')
})
test('t3 seeded', () => {
  const v = join(dir, 'v3.py'), c = join(dir, 'c3.py')
  writeFileSync(v, 'seed-me')
  const r = syncBridgeCopy({ vendorPath: v, copyPath: c })
  assert.equal(r.action, 'seeded'); assert.equal(readFileSync(c, 'utf8'), 'seed-me')
})
test('t4 vendor missing', () => {
  const r = syncBridgeCopy({ vendorPath: join(dir, 'nope.py'), copyPath: join(dir, 'x.py') })
  assert.equal(r.action, 'vendor-missing'); assert.equal(r.synced, false)
})
test('t5 whitelist allow', () => {
  gateToolCall(['bili_search', 'bili_reply'], 'bili_search')
})
test('t6 whitelist reject', () => {
  assert.throws(() => gateToolCall(['bili_search'], 'bili_ghost'), /桥未注册/)
})
test('t7 whitelist empty passes', () => {
  gateToolCall([], 'anything')
})
test('t8 constant', () => {
  assert.equal(BRIDGE_PROTOCOL_VERSION, 1)
})
test('t9 teardown', () => { rmSync(dir, { recursive: true, force: true }); assert.ok(!existsSync(dir)) })
