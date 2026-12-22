import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS } from '../lib/config.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'client.js'), 'utf8')
const fieldsBlock = src.match(/const FIELDS = \[([\s\S]*?)\n    \];/)[1]
const paths = [...fieldsBlock.matchAll(/path: \["([A-Za-z0-9_]+)"\]/g)].map((m) => m[1])
const fieldEntries = [...fieldsBlock.matchAll(/\{ group: "([^"]+)", kind: "([^"]+)", path: \["([A-Za-z0-9_]+)"\]/g)].map((m) => ({ group: m[1], kind: m[2], path: m[3] }))

test('设置页 FIELDS 覆盖 config.mjs 全部默认键（windows 由时段编辑器自绘）', () => {
  const keys = Object.keys(DEFAULTS)
  const missing = keys.filter((k) => !paths.includes(k))
  assert.deepEqual(missing, ['windows'])
  assert.equal(fieldEntries.length, keys.length - 1)
})

test('每个字段的 group 都在 GROUPS 里，且每个组至少一条', () => {
  const groups = [...src.match(/const GROUPS = \[([^\]]+)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  for (const f of fieldEntries) assert.ok(groups.includes(f.group), 'group missing: ' + f.group)
  for (const g of groups) assert.ok(fieldEntries.some((f) => f.group === g), 'empty group: ' + g)
})

test('字段 path 不重复', () => {
  assert.equal(new Set(paths).size, paths.length)
})

test('fieldControl 的 select 分支是活代码：排在默认明文 input 之前，且用 setCfg 写回', () => {
  const start = src.indexOf('const fieldControl = (f) => {')
  const body = src.slice(start, src.indexOf('const badges = [', start))
  const sel = body.indexOf('if (f.kind === "select")')
  const txt = body.lastIndexOf('type: "text"')
  assert.ok(sel > -1, 'select branch missing')
  assert.ok(txt > -1, 'text fallback missing')
  assert.ok(sel < txt, 'select branch must come before the default text input')
  const selBlock = body.slice(sel, body.indexOf('if (f.kind === "textarea")', sel))
  assert.match(selBlock, /setCfg\(\(c\) => setPath\(c, f\.path, e\.target\.value\)\)/)
  assert.ok(!/String\(v\)/.test(body), 'no dead v reference')
  assert.ok(!/onChange: \(e\) => set\(/.test(body), 'no undefined set() call')
})

test('fieldControl 支持 textarea 与 password 控件', () => {
  assert.match(src, /f\.kind === "textarea"/)
  assert.match(src, /f\.kind === "password"/)
  const kinds = new Set(fieldEntries.map((f) => f.kind))
  for (const k of kinds) {
    assert.ok(['switch', 'number', 'list', 'select', 'textarea', 'password', 'text'].includes(k), 'unknown kind: ' + k)
  }
})

test('apiKey 用 password 控件，promptOverrides 用 textarea', () => {
  const api = fieldEntries.find((f) => f.path === 'apiKey')
  const po = fieldEntries.find((f) => f.path === 'promptOverrides')
  assert.equal(api.kind, 'password')
  assert.equal(po.kind, 'textarea')
})

test('JSON 调试编辑器存在且接进日常 tab（应用走 setCfg，不直接写盘）', () => {
  assert.match(src, /function JsonEditor\(/)
  assert.match(src, /"data-bo-json-editor": ""/)
  assert.match(src, /JSON\.parse\(text\)/)
  assert.match(src, /onApply\(next\)/)
  assert.match(src, /h\(JsonEditor, \{ cfg, onApply: \(next\) => setCfg\(/)
  assert.match(src, /调试：整份设置（JSON）/)
})

test('select 字段的 options 全在 DEFAULTS 或明确枚举里（防止漏选项）', () => {
  for (const m of fieldsBlock.matchAll(/kind: "select", path: \["([A-Za-z0-9_]+)"\][^\n]*options: \[([^\]]+)\]/g)) {
    const key = m[1]
    const opts = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1])
    assert.ok(opts.length >= 2, 'select needs options: ' + key)
    assert.ok(opts.includes(String(DEFAULTS[key])), 'default not in options: ' + key)
  }
})

test('诊断 tab：DiagnosePane 读 /health /deps /runlog，接进设置页 tab', () => {
  const i = src.indexOf('function DiagnosePane()')
  assert.ok(i > -1, 'DiagnosePane missing')
  const block = src.slice(i, src.indexOf('function BiliOneSection()', i))
  assert.match(block, /api\("GET", "\/health"\)/)
  assert.match(block, /api\("GET", "\/deps"\)/)
  assert.match(block, /api\("GET", "\/runlog\?n=20"\)/)
  assert.ok(block.indexOf('/health') < block.indexOf('/deps'))
  const tabs = src.slice(src.indexOf('bo-tabs', src.indexOf('function BiliOneSection')), src.indexOf('bo-tabs', src.indexOf('function BiliOneSection')) + 600)
  assert.match(tabs, /\["diag", "诊断"\]/)
  assert.match(src, /tab === "diag" \? h\(DiagnosePane\) : null/)
  assert.ok(!/document\.cookie/.test(block), 'diagnose must not read cookies client-side')
})

test('设置页指标行（F6）：Metric 展示今日已刷/待看队列/MCP 桥，数据来自 /status', () => {
  const block = src.slice(src.indexOf('function BiliOneSection()'))
  assert.match(block, /"data-bo-setmetrics": "", "data-bo-metrics": ""/)
  assert.match(block, /h\(Metric, \{ label: "今日已刷"/)
  assert.match(block, /h\(Metric, \{ label: "待看队列"/)
  assert.match(block, /h\(Metric, \{ label: "MCP 桥"/)
  const index = readFileSync(join(root, 'index.js'), 'utf8')
  const at = index.indexOf("'GET /status'")
  assert.ok(at > -1)
  const statusBlock = index.slice(at, index.indexOf("'POST /login/start'", at))
  assert.match(statusBlock, /queue: .*laterStore\.list\(\)/)
  assert.match(statusBlock, /mcpRunning: Boolean\(mcp\.running\)/)
})

test('设置页高级项放 Fold（F6 / P3）：依赖体检与最近运行默认收起，点才展开', () => {
  const fold = src.indexOf('function Fold(')
  assert.ok(fold > -1, 'Fold component missing')
  const foldBlock = src.slice(fold, src.indexOf('/** 指标格 */', fold))
  for (const d of ['data-bo-fold', 'data-bo-fold-head', 'data-bo-fold-body', 'children']) assert.ok(foldBlock.includes(d), 'Fold missing ' + d)
  assert.match(foldBlock, /open \? h\('div'/)
  const i = src.indexOf('function DiagnosePane()')
  const block = src.slice(i, src.indexOf('function BiliOneSection()', i))
  assert.match(block, /const \[openDeps, setOpenDeps\] = useState\(false\)/)
  assert.match(block, /const \[openRun, setOpenRun\] = useState\(false\)/)
  assert.match(block, /h\(Fold, \{ label: "依赖体检"[^}]*open: openDeps, onToggle: \(\) => setOpenDeps\(!openDeps\) \}/)
  assert.match(block, /h\(Fold, \{ label: "最近运行（日志）"[^}]*open: openRun, onToggle: \(\) => setOpenRun\(!openRun\) \}/)
  assert.ok(!/h\(Card, \{ title: "依赖体检"/.test(block), '依赖体检 still naked Card')
  assert.ok(!/h\(Card, \{ title: "最近运行"/.test(block), '最近运行 still naked Card')
})

test('设置页头像块只在「日常」tab 显示（与谷时段/字段组一致，其它 tab 不露）', () => {
  const grp = src.match(/h\("div", \{ className: "bo-group", style: \{ marginTop: 8 \}, hidden: tab !== "daily" \}, "桌宠头像[^"]*"\)/)
  assert.ok(grp, '头像 group 必须带 hidden: tab !== "daily"')
  const rows = src.match(/h\("div", \{ className: "bo-rows", hidden: tab !== "daily" \},\s*\n\s*h\("div", \{ className: "bo-note" \}, avatar \?/)
  assert.ok(rows, '头像 rows 容器必须同样 hidden: tab !== "daily"')
})

test('hidden 属性压得住 .bo-rows 的 display:flex（[hidden]{display:none!important} 必须存在）', () => {
  assert.match(src, /\[hidden\]\{display:none!important\}/)
})

test('设置页「不想理的人」看得到：拉 GET /ignored，带放行（/ignored/delete）与清空（/ignored/clear）', () => {
  assert.ok(src.includes('"data-bo-ignored"'), '缺 ignored 区块')
  assert.match(src, /api\("GET", "\/ignored"\)/)
  assert.match(src, /api\("POST", "\/ignored\/delete", \{ bvid: it\.bvid, uid: it\.uid \}\)/)
  assert.match(src, /api\("POST", "\/ignored\/clear", \{\}\)/)
  assert.match(src, /const \[ignored, setIgnored\] = useState\(\{ total: 0, items: \[\] \}\)/)
  assert.match(src, /data-bo-ignored-empty/)
})
