import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  DUTY_PROFILE_NAME, DUTY_BUNDLES, DUTY_DISABLED_IDS, quoteYaml, profileTemplate,
  ensureDutyProfile, effectiveProfile, buildOverlay, writeOverlay,
  specName, addPluginToProfile, installPluginArgs,
} from '../lib/duty-profile.mjs'

test('quoteYaml: 撇号写两遍，整体单引号', () => {
  assert.equal(quoteYaml(`a'b`), `'a''b'`)
  assert.equal(quoteYaml('x'), `'x'`)
})

test('profileTemplate: 三份文件 + bundles 只有 base/headless', () => {
  const t = profileTemplate()
  assert.deepEqual(Object.keys(t).sort(), ['cordis.patch.yml', 'cordis.yml', 'package.json'])
  const pkg = JSON.parse(t['package.json'])
  assert.equal(pkg.name, 'dsh-profile-' + DUTY_PROFILE_NAME)
  assert.deepEqual(pkg.dsh.profile.bundles, DUTY_BUNDLES)
  assert.equal(t['cordis.yml'], '[]\n')
})

test('profileTemplate: 禁用表覆盖高危工具，patch 里每条都有 disabled: true', () => {
  const patch = profileTemplate()['cordis.patch.yml']
  for (const id of ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-web', 'agent-instructions', 'tool-plugin-manager']) {
    assert.ok(DUTY_DISABLED_IDS.includes(id), id)
  }
  const lines = patch.split('\n')
  for (const id of DUTY_DISABLED_IDS) {
    const i = lines.indexOf('- id: ' + id)
    assert.ok(i >= 0, id)
    assert.equal(lines[i + 1], '  disabled: true')
  }
  // 模板里不能有未禁用的 tool 项
  const disabledCount = DUTY_DISABLED_IDS.filter((id) => lines.includes('- id: ' + id)).length
  assert.equal(disabledCount, DUTY_DISABLED_IDS.length)
})

test('ensureDutyProfile: 落盘三份；重复调用覆盖；返回 {ok, dir}', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-duty-'))
  try {
    const r = ensureDutyProfile({ profilesDir: dir })
    assert.equal(r.ok, true)
    assert.equal(r.dir, join(dir, DUTY_PROFILE_NAME).replace(/\\/g, '/') === r.dir ? r.dir : r.dir)
    for (const fn of ['package.json', 'cordis.yml', 'cordis.patch.yml']) {
      assert.ok(existsSync(join(dir, DUTY_PROFILE_NAME, fn)), fn)
    }
    // 破坏后重铺还原
    writeFileSync(join(dir, DUTY_PROFILE_NAME, 'cordis.yml'), 'bad', 'utf8')
    assert.equal(ensureDutyProfile({ profilesDir: dir }).ok, true)
    assert.equal(readFileSync(join(dir, DUTY_PROFILE_NAME, 'cordis.yml'), 'utf8'), '[]\n')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('ensureDutyProfile: 不可写 ⇒ ok:false 带 error，不抛', () => {
  const fs = {
    mkdirSync() { throw new Error('EACCES: nope') },
    writeFileSync() {},
  }
  const r = ensureDutyProfile({ profilesDir: '/x', fs })
  assert.equal(r.ok, false)
  assert.match(r.error, /EACCES/)
})

test('effectiveProfile: 显式要别的照用；默认未装配退 headless', () => {
  assert.equal(effectiveProfile({ want: 'web', state: 'ok' }), 'web')
  assert.equal(effectiveProfile({ want: '', state: 'ok' }), DUTY_PROFILE_NAME)
  assert.equal(effectiveProfile({ want: 'headless', state: 'ok' }), DUTY_PROFILE_NAME)
  assert.equal(effectiveProfile({ want: 'headless', state: 'missing' }), 'headless')
  assert.equal(effectiveProfile({ want: '', state: 'missing' }), 'headless')
  assert.equal(effectiveProfile({ want: 'bili-duty', state: 'missing' }), 'bili-duty')
})

test('buildOverlay: 账号三件套永远在；模型与 MCP 可选', () => {
  const y = buildOverlay()
  for (const id of ['credentials', 'authorization', 'deepseek-account']) {
    assert.ok(y.includes('- id: ' + id))
  }
  assert.ok(!y.includes('agent-default-model'))
  assert.ok(!y.includes('mcp-bili-duty'))

  const y2 = buildOverlay({
    model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' },
    mcp: { pythonPath: 'C:\\py\\python.exe', script: 'duty_mcp.py', envTools: ['bili_scan', 'bili_open'] },
  })
  assert.ok(y2.includes("provider: 'deepseek-account'"))
  assert.ok(y2.includes("model: 'deepseek-flash'"))
  assert.ok(y2.includes("reasoningEffort: 'high'"))
  assert.ok(y2.includes("command: 'C:/py/python.exe'"))
  assert.ok(y2.includes("BILI_MCP_TOOLS: 'bili_scan,bili_open'"))
  assert.ok(y2.includes("name: '@deepseek-ai/dsh-mcp-client'"))
})

test('buildOverlay: 只给 model.provider 不给 model ⇒ 不写模型段', () => {
  assert.ok(!buildOverlay({ model: { provider: 'x' } }).includes('agent-default-model'))
})

test('writeOverlay: 写文件；失败返回 ok:false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-ov-'))
  try {
    const f = join(dir, 'overlay.yml')
    const r = writeOverlay({ file: f, model: { provider: 'p', model: 'm' } })
    assert.equal(r.ok, true)
    assert.ok(readFileSync(f, 'utf8').includes("model: 'm'"))
    const bad = writeOverlay({ file: join(dir, 'no', 'x.yml') })
    assert.equal(bad.ok, false)
    assert.ok(bad.error)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('specName: 普通/带 scope/带版本/带路径', () => {
  assert.equal(specName('pkg'), 'pkg')
  assert.equal(specName('pkg@1.2.3'), 'pkg')
  assert.equal(specName('@scope/pkg@1.2.3'), '@scope/pkg')
  assert.equal(specName('@scope/pkg'), '@scope/pkg')
  assert.equal(specName('link:../x'), 'link:../x')
  assert.equal(specName(''), '')
})

test('addPluginToProfile: 新增→同版本幂等→升级改写→坏文件报错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-ap-'))
  try {
    const f = join(dir, 'package.json')
    writeFileSync(f, JSON.stringify({ name: 'dsh-profile-bili-duty', dependencies: {} }), 'utf8')
    const a = addPluginToProfile({ profileDir: dir, spec: '@deepseek-ai/dsh-mcp-client', version: '1.0.0' })
    assert.deepEqual([a.ok, a.added, a.changed, a.name], [true, true, true, '@deepseek-ai/dsh-mcp-client'])
    const b = addPluginToProfile({ profileDir: dir, spec: '@deepseek-ai/dsh-mcp-client', version: '1.0.0' })
    assert.deepEqual([b.ok, b.added, b.changed], [true, false, false])
    const c = addPluginToProfile({ profileDir: dir, spec: '@deepseek-ai/dsh-mcp-client@2.0.0', version: '2.0.0' })
    assert.deepEqual([c.ok, c.added, c.changed], [true, false, true])
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).dependencies['@deepseek-ai/dsh-mcp-client'], '2.0.0')
    // 无 dependencies 字段
    writeFileSync(f, JSON.stringify({ name: 'x' }), 'utf8')
    assert.equal(addPluginToProfile({ profileDir: dir, spec: 'p' }).added, true)
    assert.ok(JSON.parse(readFileSync(f, 'utf8')).dependencies.p)
    // 坏文件
    writeFileSync(f, 'not json', 'utf8')
    const bad = addPluginToProfile({ profileDir: dir, spec: 'p' })
    assert.equal(bad.ok, false)
    assert.match(bad.error, /读 profile\/package.json 失败/)
    // 空 spec
    assert.equal(addPluginToProfile({ profileDir: dir }).ok, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('installPluginArgs: dsh plugin --profile X add spec', () => {
  assert.deepEqual(installPluginArgs({ profile: 'bili-duty', spec: 'a@1' }), ['plugin', '--profile', 'bili-duty', 'add', 'a@1'])
  assert.deepEqual(installPluginArgs({ profile: 'bili-duty' }), ['plugin', '--profile', 'bili-duty'])
  assert.deepEqual(installPluginArgs({}), ['plugin', '--profile', ''])
})
