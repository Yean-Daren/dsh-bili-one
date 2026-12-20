import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const cfg = readFileSync(new URL('../lib/config.mjs', import.meta.url), 'utf8')

test('接线：index.js 引 duty 两个模块 + exec.runSpawn', () => {
  assert.match(index, /from '\.\/lib\/duty-run\.mjs'/)
  assert.match(index, /from '\.\/lib\/duty-profile\.mjs'/)
  assert.match(index, /import \{ runSpawn \} from '\.\/lib\/exec\.mjs'/)
})

test('接线：makeDutyRunner 用 runSpawn + resolveDsh + prepare', () => {
  assert.match(index, /makeDutyRunner\(\{/)
  assert.match(index, /spawn:\s*runSpawn/)
  assert.match(index, /resolve:\s*\(\)\s*=>\s*resolveDsh\(/)
  assert.match(index, /prepare:\s*dutyPrepare/)
})

test('接线：路由 /duty/status /duty/run /duty/stop /duty/profile /duty/plugin 都在', () => {
  for (const k of ['duty/status', 'duty/run', 'duty/stop', 'duty/profile', 'duty/plugin']) {
    assert.ok(index.includes(k), k)
  }
  // 矩阵 :210：手动入口改走 dutySafe（precheck + 异常归一），底层仍调 dutyRunner.run
  assert.match(index, /const dutySafe = makeDutySafe\(\{\s*runner: dutyRunner,/)
  assert.match(index, /'POST \/duty\/run': route\('POST', '\/duty\/run', async \(body\) => dutySafe\.run\(/)
  assert.match(index, /dutyRunner\.stop\(\)/)
  assert.match(index, /ensureDutyProfile\(\{ profilesDir: dutyProfilesDir \}\)/)
  assert.match(index, /addPluginToProfile\(\{ profileDir: r\.dir, spec/)
  assert.match(index, /installPluginArgs\(\{ profile: DUTY_PROFILE_NAME, spec \}\)/)
})

test('接线：duty lock 25 分钟 TTL（值班超时 20 分钟 + 余量）', () => {
  assert.match(index, /dutyLock = makeRunLock\(\{ file: join\(paths\.dir, DUTY_LOCK_FILE\), ttlMs: 25 \* 60_000/)
})

test('配置：DEFAULTS 与 schema 都有 5 个 duty 字段 + normalize 裁剪', () => {
  for (const k of ['dutyProfile', 'dutyModelProvider', 'dutyModelName', 'dutyMcpScript', 'dutyDshCli']) {
    assert.ok(cfg.includes(k + ':'), k)
    assert.ok(cfg.includes('DEFAULTS.' + k), k)
    assert.ok(cfg.includes('c.' + k + ' ='), k)
  }
})
