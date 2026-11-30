/**
 * probe：用「宿主真实会传的 config」跑一遍 apply。
 * 宿主传的是 Schemastery 实例化后的默认值对象，不是干净的 {}——
 * dataDir 这种字段在没填的时候可能是一个空对象，会一路穿到 join() 里炸掉。
 * 这个 probe 就是专门复现那一条。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { loadHostDeps } = await import('../lib/hostdeps.mjs')
const { makeConfig } = await import('../lib/config.mjs')

const hostDeps = await loadHostDeps()
console.log('hostDeps:', JSON.stringify(hostDeps.notes))

const Config = hostDeps.z ? makeConfig(hostDeps.z) : undefined
if (!Config) {
  console.log('❌ 没有 schemastery，没法模拟宿主 config')
  process.exit(1)
}

// Schemastery 的 Type 是可调用的：Config({}) 就是「一切默认」的实例化结果
let hostConfig
try {
  hostConfig = Config({})
} catch (e) {
  console.log('Config({}) 抛错：', e.message)
  process.exit(1)
}

console.log('\n--- 宿主会传进来的 config 形状 ---')
for (const k of ['dataDir', 'pythonPath', 'subModel', 'subProvider', 'ownerName']) {
  const v = hostConfig[k]
  console.log(`  ${k}: ${Object.prototype.toString.call(v)} ${JSON.stringify(v)}`)
}

const dir = mkdtempSync(join(tmpdir(), 'bilione-probe-'))
// 把数据目录钉到临时目录，免得 probe 往真的 ~/.dsh/bili-one 里写
hostConfig.dataDir = dir

const tools = new Map()
const ctx = {
  tools: { register: (t) => { tools.set(t.name, t); return () => tools.delete(t.name) } },
  settings: { get: () => ({}), update: async () => {} },
  webServer: { register: (r) => { console.log(`webServer.register: ${r.kind} ${r.path}`); return () => {} } },
  effect: (fn) => { const d = fn(); return () => d?.() },
  agents: { currentInitiator: () => ({}) },
  subagents: undefined,
  logger: { info() {}, warn() {}, error() {} },
}

const mod = await import('../index.js')
try {
  mod.apply(ctx, hostConfig)
  console.log(`\n✅ apply OK，工具 ${tools.size} 个`)
} catch (e) {
  console.log(`\n❌ apply 抛错：${e.constructor.name} ${e.message}`)
  console.log(e.stack?.split('\n').slice(0, 6).join('\n'))
  process.exitCode = 1
}

// 再跑一次「dataDir 是空对象」的极端情况
try {
  const m2 = await import('../index.js?again=1')
  const cfg2 = Config({})
  cfg2.dataDir = {} // 没填 → 空对象
  m2.apply(ctx, cfg2)
  console.log('✅ dataDir 是空对象时也活着（会落到默认目录）')
} catch (e) {
  console.log(`❌ dataDir 空对象仍然炸：${e.constructor.name} ${e.message}`)
  process.exitCode = 1
}

try { rmSync(dir, { recursive: true, force: true }) } catch {}

// apply 里挂了 setInterval（调度器），不清掉进程不退；probe 跑完直接走
process.exit(process.exitCode ?? 0)
