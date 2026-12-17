/**
 * test/quiet-hours.mjs —— 静默时段（跨零点）写闸（矩阵 §5.2「静默时段（跨零点）」）
 * node --test test/quiet-hours.mjs
 * 纯时钟注入，不碰真实时间；最后两条读 index.js 源码钉「产品真的调了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { parseQuiet, inQuietWindow, makeQuietHours } from '../lib/quiet-hours.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const at = (h, m = 0) => new Date(2026, 11, 17, h, m, 0, 0)

test('parseQuiet：跨零点与同天窗口都解析出分钟', () => {
  assert.deepEqual(parseQuiet('23:00-08:00'), { startMin: 23 * 60, endMin: 8 * 60, label: '23:00-08:00' })
  assert.deepEqual(parseQuiet('22:30 - 23:30'), { startMin: 22 * 60 + 30, endMin: 23 * 60 + 30, label: '22:30-23:30' })
})

test('parseQuiet：空/off 关闭，起点=终点也视为关闭', () => {
  for (const s of [null, undefined, '', '  ', 'off', 'OFF', 'none', 'false', '00:00-00:00']) {
    assert.equal(parseQuiet(s), null, `应关闭：${String(s)}`)
  }
})

test('parseQuiet：格式错 fail-closed 抛错，不静默关闭', () => {
  assert.throws(() => parseQuiet('23:00'), /格式/)
  assert.throws(() => parseQuiet('25:00-08:00'), /时分非法/)
  assert.throws(() => parseQuiet('23:60-08:00'), /时分非法/)
  assert.throws(() => parseQuiet('abc-def'), /时分非法/)
})

test('inQuietWindow：跨零点，起点含终点不含', () => {
  const r = parseQuiet('23:00-08:00')
  assert.equal(inQuietWindow(at(23, 0), r), true)   // 起点含
  assert.equal(inQuietWindow(at(23, 30), r), true)
  assert.equal(inQuietWindow(at(2, 0), r), true)
  assert.equal(inQuietWindow(at(7, 59), r), true)
  assert.equal(inQuietWindow(at(8, 0), r), false)   // 终点不含
  assert.equal(inQuietWindow(at(12, 0), r), false)
  assert.equal(inQuietWindow(at(22, 59), r), false)
})

test('inQuietWindow：同天窗口', () => {
  const r = parseQuiet('13:00-14:00')
  assert.equal(inQuietWindow(at(12, 59), r), false)
  assert.equal(inQuietWindow(at(13, 0), r), true)
  assert.equal(inQuietWindow(at(13, 59), r), true)
  assert.equal(inQuietWindow(at(14, 0), r), false)
})

test('inQuietWindow：range 为 null 恒 false；now 支持毫秒数', () => {
  assert.equal(inQuietWindow(at(23, 30), null), false)
  assert.equal(inQuietWindow(at(23, 30).getTime(), parseQuiet('23:00-08:00')), true)
  assert.throws(() => inQuietWindow('not-a-date', parseQuiet('23:00-08:00')), /now 非法/)
})

test('makeQuietHours：未配置时不拦（默认关闭）', () => {
  const q = makeQuietHours({ spec: '', now: () => at(23, 30).getTime() })
  assert.equal(q.active(), null)
  assert.equal(q.check('bili_reply'), null)
})

test('makeQuietHours：静默期内 active 返回窗口、check 给出 QUIET_HOURS 与提示', () => {
  const q = makeQuietHours({ spec: '23:00-08:00', now: () => at(23, 30).getTime() })
  assert.deepEqual(q.active(), { startMin: 23 * 60, endMin: 8 * 60, label: '23:00-08:00' })
  const c = q.check('bili_reply')
  assert.equal(c.biliCode, 'QUIET_HOURS')
  assert.equal(c.retryable, true)
  assert.equal(c.window, '23:00-08:00')
  assert.match(c.hint, /bili_reply/)
  assert.match(c.hint, /BILI_QUIET_HOURS/)
})

test('makeQuietHours：跨过 08:00 就放行；spec 为函数时每次现读', () => {
  let t = at(7, 59).getTime()
  const q = makeQuietHours({ spec: '23:00-08:00', now: () => t })
  assert.ok(q.check('bili_like'))
  t = at(8, 0).getTime()
  assert.equal(q.check('bili_like'), null)

  let spec = '23:00-08:00'
  const q2 = makeQuietHours({ spec: () => spec, now: () => at(23, 30).getTime() })
  assert.ok(q2.check('x'))
  spec = 'off'
  assert.equal(q2.check('x'), null)
})

test('makeQuietHours：坏 spec 在 check 时抛错（不静默放行）', () => {
  const q = makeQuietHours({ spec: 'xx', now: () => at(23, 30).getTime() })
  assert.throws(() => q.check('bili_reply'), /格式/)
})

test('产品接线：index.js import 了 makeQuietHours、建了 quietHours 单例、两处写路径都 check', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.match(src, /import \{ makeQuietHours \} from '\.\/lib\/quiet-hours\.mjs'/)
  assert.match(src, /const quietHours = makeQuietHours\(\{\}\)/)
  const checks = src.match(/quietHours\.check\(name\)/g) || []
  assert.ok(checks.length >= 2, `应至少两处写路径 check（callRawInner + liveCall），实际 ${checks.length}`)
  // 静默检查必须在 traffic.beforeWrite 之前：被拦下的写不该留痕「已发送」。
  const i1 = src.indexOf('const quietHours = makeQuietHours')
  const iCheck1 = src.indexOf('quietHours.check(name)', i1)
  const iBefore1 = src.indexOf('traffic.beforeWrite({\n        url: `mcp://${name}`', i1)
  assert.ok(iCheck1 > i1 && iBefore1 > iCheck1, 'call() 的静默检查应在 traffic.beforeWrite 之前')
  const iCheck2 = src.indexOf('quietHours.check(name)', iCheck1 + 1)
  const iBefore2 = src.indexOf('traffic.beforeWrite({ url: `live://${name}`', iCheck1)
  assert.ok(iCheck2 > iCheck1 && iBefore2 > iCheck2, 'liveCall() 的静默检查应在 traffic.beforeWrite 之前')
  assert.match(src, /BILI_QUIET_HOURS/, '错误提示应给出配置环境变量名')
})
