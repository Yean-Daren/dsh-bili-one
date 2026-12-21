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

test('前端 op 参数对齐（2026-12-21 实测修）：推荐/热门/排行/每周/热搜词 各用对参数', () => {
  // HomePane 推荐不能用 page/count（后端 BAD_PARAM：这个动作不收参数：page, count）
  const home = src.slice(src.indexOf('function HomePane('), src.indexOf('function Pager('))
  assert.ok(!home.includes('bili_recommend'), 'HomePane 不再重复拉推荐（FeedPane 统一拉）')
  assert.ok(!/bili_recommend"\s*,\s*page/.test(src))
  const feed = src.slice(src.indexOf('function FeedPane('), src.indexOf('function fmtSec('))
  assert.ok(feed.includes('{ op: "bili_recommend", size: 20 }'), 'FeedPane 推荐用 size')
  assert.ok(feed.includes('bili_hot", page, size: 20'))
  assert.ok(feed.includes('bili_rank", limit: 20'))
  assert.ok(feed.includes('bili_weekly", limit: 20'))
  assert.ok(/sec === "hot" \? h\(Pager/.test(feed), "Pager 只在 hot 显示（热搜词已移出二级 tab）")
  assert.ok(!feed.includes("buzzwords"), "热搜词不再占二级 tab（蓝图12 §二）")
})

test('前端错误话术：errText 把 {code,message,hint} 对象展开成文字，api 抛错走 errText', () => {
  assert.ok(src.includes('function errText('))
  const i = src.indexOf('async function api(')
  const body = src.slice(i, i + 900)
  assert.ok(body.includes('errText('), 'api 抛错用 errText')
  assert.ok(!body.includes('new Error((data && (data.error || data.why))'), '不再把对象直接塞进 Error')
})

test('FeedPane 非空列表分支保留子 tab 条（防加载完子 tab 消失）', () => {
  const feed = src.slice(src.indexOf('function FeedPane('), src.indexOf('function fmtSec('))
  const idx = feed.indexOf('if (!list.length)')
  assert.ok(idx > 0)
  const tail = feed.slice(idx)
  assert.ok(tail.includes('return h(React.Fragment, null, secBar,'), 'list 分支 return 带 secBar')
})

test('悬浮小窗 ×/— 能点（bar 的 pointerdown 不能吞掉 button 点击）', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(src.includes('e.target.closest("button")'), 'onBarDown 跳过按钮')
})

test('F5 消息页四格 Metric 接线：InboxPane 拉 bili_inbox 并渲染 未读/私信/回复/@我', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const i = src.indexOf('function InboxPane(')
  assert.ok(i > 0)
  const pane = src.slice(i, src.indexOf('function FavPane('))
  assert.ok(pane.includes('"bili_inbox"'), 'InboxPane 调 bili_inbox')
  assert.ok(pane.includes('"data-bo-metrics"'), 'InboxPane 渲染 Metric 行')
  for (const label of ['未读', '私信', '回复', '@我']) assert.ok(pane.includes('label: "' + label + '"'), 'Metric ' + label)
  assert.ok(pane.includes('Metric({ label: "未读"'), '用 Metric 组件')
  assert.ok(/const \[r, u\] = await Promise\.all/.test(pane), 'bili_dms 与 bili_inbox 并发拉')
})

test('F5 收藏页双栏：左收藏夹列表 + 右内容网格（data-bo-favsplit/side/favlists/main），载完自动选首个夹', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const i = src.indexOf('function FavPane(')
  const e = src.indexOf('function BiliOnePanel(')
  assert.ok(i > 0 && e > i)
  const pane = src.slice(i, e)
  for (const k of ['data-bo-favsplit', 'data-bo-favside', 'data-bo-favlists', 'data-bo-favmain', 'data-bo-fav-on']) {
    assert.ok(pane.includes('"' + k + '"'), 'FavPane 含 ' + k)
  }
  assert.ok(pane.includes('"bili_favcontent"'), '拉内容')
  assert.ok(pane.includes('"bili_favlists"'), '拉收藏夹')
  assert.ok(pane.includes('loadContent(ls[0].id, 1, null)'), '载完列表自动选首个夹并拉内容')
  assert.ok(pane.includes('return h("div", { "data-bo-favsplit": "" }, left, right)'), '双栏同时渲染')
  assert.ok(src.includes('[data-bo-favsplit]{display:grid;grid-template-columns:220px minmax(0,1fr)'), '双栏 CSS 存在')
})

test('蓝图12 §二：一级 tab 叫首页，热搜词降级为首页顶部搜索框联想', () => {
  const tabs = src.match(/const PANEL_TABS = \[([\s\S]*?)\];/)[1]
  assert.ok(tabs.includes('label: "首页"'), '一级 tab label 是 首页')
  assert.ok(!tabs.includes('label: "今日"'), '不再叫 今日')
  const secs = src.match(/const SECS = \[([\s\S]*?)\];/)[1]
  assert.ok(!secs.includes('buzzwords'), '二级 tab 不含热搜词')
  assert.ok(src.includes('function HomeSearch('), '有 HomeSearch 组件')
  const home = src.slice(src.indexOf('function HomePane('), src.indexOf('function Pager('))
  assert.ok(home.includes('h(HomeSearch'), 'HomePane 挂上搜索框')
  const hs = src.slice(src.indexOf('function HomeSearch('), src.indexOf('function HomePane('))
  assert.ok(hs.includes('bili_buzzwords'), '联想词来自 bili_buzzwords')
  assert.ok(hs.includes('onPick'), '选中/回车交给 onPick')
})
