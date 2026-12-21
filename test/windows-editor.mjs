import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalize } from '../lib/config.mjs'
import { valleyWindows, inValley } from '../lib/state.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const client = readFileSync(join(root, 'client.js'), 'utf8')
const index = readFileSync(join(root, 'index.js'), 'utf8')
const editorBlock = client.match(/function WindowsEditor\(\{ list, onChange \}\) \{([\s\S]*?)\n    \}/)[1]
const sectionBlock = client.match(/function BiliOneSection\(\) \{([\s\S]*?)\n    \}\n/)[1]

test('WindowsEditor 三种动作：增（补一条开着的默认时段）', () => {
  assert.match(editorBlock, /const add = \(\) => onChange\(rows\.concat\(\[\{ label: "时段 " \+ \(rows\.length \+ 1\), start: "12:00", end: "14:00", off: false \}\]\)\)/)
  assert.match(editorBlock, /\+\s*添加时段/)
})

test('WindowsEditor 删：删空时留一条 off:true 占位（不能被后端回退成旧两槽）', () => {
  assert.match(editorBlock, /const del = \(i\) => \{/)
  assert.match(editorBlock, /next\.length \? next : \[\{ label: "（已全部关闭）", start: "00:00", end: "00:00", off: true \}\]/)
})

test('WindowsEditor 单独开关：Switch 接 off 取反；改时间/名称接 upd', () => {
  assert.match(editorBlock, /h\(Switch, \{ on: w\.off !== true, onChange: \(on\) => upd\(i, \{ off: !on \}\) \}\)/)
  assert.match(editorBlock, /onChange: \(e\) => upd\(i, \{ start: e\.target\.value \}\)/)
  assert.match(editorBlock, /onChange: \(e\) => upd\(i, \{ end: e\.target\.value \}\)/)
  assert.match(editorBlock, /onChange: \(e\) => upd\(i, \{ label: e\.target\.value \}\)/)
})

test('接线：BiliOneSection 把 cfg.windows 交给 WindowsEditor，改动写回 cfg.windows', () => {
  assert.match(sectionBlock, /h\(WindowsEditor, \{ list: windows, onChange: \(next\) => setCfg\(\(c\) => Object\.assign\(\{\}, c, \{ windows: next \}\)\) \}\)/)
  assert.match(sectionBlock, /const save = async \(\) => \{[\s\S]*?api\("POST", "\/config", \{ config: cfg \}\)/)
})

test('后端：POST /config 走 saveConfig 并 refreshCfg；/status.windows 由 valleyWindows(cfg) 算出', () => {
  assert.match(index, /'POST \/config': route\('POST', '\/config', async \(body\) => \{[\s\S]*?saveConfig\(ctx\.settings, join\(CRED_BASE, 'config\.json'\), patch\)[\s\S]*?refreshCfg\(\)/)
  assert.match(index, /windows: \(\(\) => \{ const w = valleyWindows\(cfg\); const arr = Object\.values\(w\)\.map\(\(v\) => `\$\{v\.label \? v\.label \+ ' ' : ''\}\$\{v\.start\}–\$\{v\.end\}`\); return arr\.length \? arr : \['无（工作日不在谷时）'\] \}\)\(\)/)
})

test('normalize：windows 非法行丢弃、Label 默认、非法时间回退、最多 12 段、off 只认 true/true/1', () => {
  const r = normalize({ windows: [null, 'x', { label: '  ', start: 'xx', end: 'yy' }, { label: '午间', start: '11:30', end: '13:00', off: 'true' }, { label: '关掉的', start: '01:00', end: '02:00', off: 'false' }] })
  assert.equal(r.windows.length, 3)
  assert.deepEqual(r.windows[0], { label: '时段 1', start: '12:00', end: '14:00', off: false })
  assert.deepEqual(r.windows[1], { label: '午间', start: '11:30', end: '13:00', off: true })
  assert.equal(r.windows[2].off, false, "off:'false' 不能被当 true")
  const many = normalize({ windows: Array.from({ length: 30 }, (_, i) => ({ label: 'x' + i, start: '01:00', end: '02:00' })) }).windows
  assert.equal(many.length, 12)
  assert.deepEqual(normalize({ windows: 'nope' }).windows, [])
})

test('valleyWindows：非空列表接管 noon/night；off 行不生效；全关=工作日无谷时', () => {
  const cfg = normalize({ windows: [{ label: '午间', start: '11:30', end: '13:00' }, { label: '关', start: '01:00', end: '02:00', off: true }] })
  const w = valleyWindows(cfg)
  assert.deepEqual(Object.values(w).map((x) => `${x.label} ${x.start}-${x.end}`), ['午间 11:30-13:00'])
  const off = normalize({ windows: [{ label: '关', start: '01:00', end: '02:00', off: true }] })
  assert.deepEqual(Object.keys(valleyWindows(off)), [])
  const legacy = normalize({ windows: [], noon: true, noonWindow: '12:00-14:00', night: false })
  assert.deepEqual(Object.keys(valleyWindows(legacy)), ['noon'])
})

test('valleyWindows 结果进 inValley：新增时段在窗口内判 true，窗外 false', () => {
  const cfg = normalize({ windows: [{ label: '自定义', start: '10:00', end: '11:00' }] })
  const w = valleyWindows(cfg)
  assert.equal(inValley(new Date(2026, 11, 21, 10, 30), w), true)
  assert.equal(inValley(new Date(2026, 11, 21, 12, 30), w), false)
})
