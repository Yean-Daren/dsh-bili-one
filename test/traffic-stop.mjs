// 停止类写操作的幂等放行。
//
// 为什么单独立这一组：`bili_live_watch_stop` / `bili_live_audio_stop` 在探活第二轮
// 稳定报「相同操作已经发过一遍了，不重复发」—— 那是 dedupe 把「再停一次」当成了重复发送。
// 停一次和停两次，真实结果都是「已经停了」，报错只会让模型以为没停成、转去重试或换别的招。
// 这里钉死三件事：普通写照旧拦、停止类放行、返回的仍是指纹同一个 id。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { createTrafficGuard, fingerprint } = await import('../lib/traffic.mjs')

function freshGuard() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-traffic-stop-'))
  const file = path.join(dir, 'traffic.json')
  const g = createTrafficGuard({
    file,
    settings: { writeGapSec: 0, dmGapSec: 0, writeDaily: 100, writeHourly: 100 },
  })
  return { g, dir, file }
}

const URL = 'live://bili_live_watch_stop'
const BODY = { room_id: 23058 }

test('普通写：同一条发两遍照旧被拦', () => {
  const { g } = freshGuard()
  const id = g.beforeWrite({ url: 'live://bili_live_send', body: { text: 'hi' }, kind: 'write' })
  g.markSent(id)
  assert.throws(
    () => g.beforeWrite({ url: 'live://bili_live_send', body: { text: 'hi' }, kind: 'write' }),
    /相同操作已经发过一遍/,
  )
})

test('停止类：allowRepeat 放行，且返回同一个指纹 id', () => {
  const { g } = freshGuard()
  const first = g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true })
  g.markSent(first)
  const again = g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true })
  assert.equal(again, first, '再停一次要落到同一条指纹上（不是新记录）')
  assert.equal(again, fingerprint(URL, BODY))
})

test('停止类不带 allowRepeat 时仍然被拦（默认行为不变）', () => {
  const { g } = freshGuard()
  const id = g.beforeWrite({ url: URL, body: BODY, kind: 'write' })
  g.markSent(id)
  assert.throws(() => g.beforeWrite({ url: URL, body: BODY, kind: 'write' }), /相同操作已经发过一遍/)
})

test('重复的 stop 不吃发言额度：停播不是发言', () => {
  const { g } = freshGuard()
  const a = g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true })
  g.markSent(a)
  const b = g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true })
  g.markSent(b)
  assert.equal(a, b)
  assert.equal(g.status().writeDay, 1, '第二次是「再确认一次已停」，没真发东西，不记账')
})

test('pending（发了没确认）的重复仍要拦 —— 那是结果不明的真危险', () => {
  const { g } = freshGuard()
  const id = g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true })
  g.markUncertain(id)
  assert.throws(
    () => g.beforeWrite({ url: URL, body: BODY, kind: 'write', allowRepeat: true }),
    /上次发出去了但没确认结果/,
  )
})

// ── 状态文件格式版本 ──────────────────────────────────────────────
// 版本对不上时**绝不能退回 empty()**：那等于把当天额度、退避、指纹全清零，闸门就开了。

test('老状态文件（没有 protocol 字段）照样能读，账不丢', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-traffic-old-'))
  const file = path.join(dir, 'traffic.json')
  // 先造一个「老版本」文件：有今天的账，没有 protocol 字段。
  // day/hour 必须是当天，否则 rollClock 会按跨天逻辑把账清零（那是另一条正确行为）。
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const hour = `${day}T${String(d.getHours()).padStart(2, '0')}`
  fs.writeFileSync(file, JSON.stringify({ v: 1, day, hour, writeDay: 7, readDay: 2, prints: {}, printsAt: {} }))
  const g = createTrafficGuard({ file, settings: { writeGapSec: 0, writeDaily: 100 } })
  assert.equal(g.status().writeDay, 7, '老文件的账要接着算，不能当成 0')
})

test('状态文件格式版本不符时直接抛，不许静默清零', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-traffic-ver-'))
  const file = path.join(dir, 'traffic.json')
  fs.writeFileSync(file, JSON.stringify({ v: 1, protocol: 999, writeDay: 7 }))
  assert.throws(
    () => createTrafficGuard({ file }),
    /写闸状态文件格式不符：文件 v999，本进程要 v2/,
    '版本不符必须炸出来，让人去对版本，而不是悄悄把额度清零',
  )
})

test('写进去的状态带 protocol，二次加载认得出', () => {
  const { g, file } = freshGuard()
  const id = g.beforeWrite({ url: URL, body: BODY, kind: 'write' })
  g.markSent(id)
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(raw.protocol, 2, '落盘必须带格式版本')
})
