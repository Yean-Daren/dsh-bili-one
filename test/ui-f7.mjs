import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'client.js'), 'utf8')

test('F7：四个注入点齐全且成对（settings.section / sidebar.panellist / main / shell.overlay）', () => {
  assert.match(src, /ctx\.slots\.inject\(\s*"settings\.section"/)
  assert.match(src, /ctx\.slots\.inject\(\s*"sidebar\.panellist"/)
  assert.match(src, /ctx\.slots\.inject\(\s*"main"/)
  assert.match(src, /ctx\.slots\.inject\(\s*"shell\.overlay"/)
  // panellist 的 id 与 main 的 key 必须同为 bili-one（宿主 sidebar 调 layout.selectPanel(id)）
  assert.match(src, /name: "sidebar\.panellist"[^}]*id: "bili-one"/)
  assert.match(src, /name: "main"[^}]*key: "bili-one"/)
})

test('F7：旧三注入点不再注册（conversation.view / conversation.input.left / sidebar.footer.action）', () => {
  assert.ok(!src.includes('slots.inject("conversation.view"'))
  assert.ok(!src.includes('slots.inject("conversation.input.left"'))
  assert.ok(!src.includes('slots.inject("sidebar.footer.action"'))
  assert.ok(!src.includes('function ScopeProbe'))
  assert.ok(!src.includes('function BiliFooterChip'))
  assert.ok(!src.includes('data-bo-probe'))
})

test('F7：历史 tab 走 HistoryTab 双视图（列表 / 卡片墙）', () => {
  assert.ok(src.includes('function HistoryTab({ openDetail })'))
  const i = src.indexOf('function HistoryTab(')
  const body = src.slice(i, src.indexOf('function HistoryPane(', i))
  assert.match(body, /sub === "list" \? h\(HistoryPane/)
  assert.match(body, /h\(WatchTab\)/)
  assert.match(body, /卡片墙/)
  assert.ok(src.includes('tab === "history" ? h(HistoryTab, { openDetail: openDetail })'), '历史 tab 用 HistoryTab')
})

test('F7：五个 tab 与卡片墙工具函数都还在', () => {
  const tabs = src.match(/const PANEL_TABS = \[([\s\S]*?)\];/)[1]
  for (const k of ['home', 'history', 'fav', 'inbox', 'settings']) assert.ok(tabs.includes('key: "' + k + '"'), k)
  assert.ok(src.includes('function WatchTab()'))
  assert.ok(src.includes('function boGroupByDay(items)'))
})

test('F7：头注释如实描述（F7（蓝图 10）+ 宿主契约原因）', () => {
  const head = src.slice(0, src.indexOf('window.__ModuleLoader__'))
  assert.ok(head.includes('F7（蓝图 10'))
  assert.ok(head.includes('selectPanel'))
  assert.ok(head.includes('已删'))
})

test('F7：注释里的注入点数与实现一致（四个）', () => {
  const n = (src.match(/ctx\.slots\.inject\(/g) || []).length
  assert.equal(n, 4, '实际 slots.inject 调用数')
  assert.ok(src.includes('四个注入点'))
})
