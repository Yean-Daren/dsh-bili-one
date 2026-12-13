/**
 * 探活脚本分档口径（源码级断言）
 *
 * 为什么要有这份测试：`scripts/tool-probe.mjs` 是「68 格能不能用」的唯一证据来源，
 * 它的分档口径错一边，整张绿账就是假的。踩过的具体坑：
 *   · 幂等层（lib/traffic.mjs:253 抛「相同操作已经发过一遍了，不重复发」）会把
 *     同一轮探活里第二次调到的 stop 类格挡下来 —— 这是**预期行为**，
 *     早期版本一律记 ERR，两次全量探活因此各背 2 个假 ERR。
 *   · 「收窄落盘」那条判据（box/registry.mjs shrink）也是同类问题，已单独修过。
 *
 * 这份测试不跑网络、不启动箱子，只读源码字符串 —— 目的是口径漂了立刻红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../scripts/tool-probe.mjs', import.meta.url), 'utf8')

test('幂等重放识别为 REPLAY，不记 ERR', () => {
  assert.match(SRC, /kind = 'REPLAY'/, '探活脚本里应有 REPLAY 档')
  assert.match(SRC, /相同操作已经发过一遍|不重复发|idempotentReplay/, 'REPLAY 判据应匹配幂等层文案')
})

test('r.err 分支里 REPLAY 先于 ERR 判定（顺序反了就等于没修）', () => {
  const i = SRC.indexOf("else if (r.err) {")
  assert.ok(i > 0, '应有 r.err 分支')
  const block = SRC.slice(i, i + 800)
  const iReplay = block.indexOf("kind = 'REPLAY'")
  const iErr = block.indexOf("kind = 'ERR'")
  assert.ok(iReplay > 0, 'r.err 分支内应有 REPLAY 判定')
  assert.ok(iErr > iReplay, 'REPLAY 必须排在 ERR 之前，否则永远走不到')
})

test('ok:false 分支同样先认 REPLAY', () => {
  const i = SRC.indexOf('r.out.ok === false')
  assert.ok(i > 0, '应有 ok:false 分支')
  const block = SRC.slice(i, i + 900)
  assert.match(block, /kind = 'REPLAY'/, 'ok:false 里也要认幂等重放（why 带同一句文案）')
})

test('汇总的「需要看」列表不含 REPLAY', () => {
  const m = SRC.match(/const bad = rows\.filter\([^)]*\)/)
  assert.ok(m, '应有 bad 过滤')
  assert.ok(!/REPLAY/.test(m[0]), 'REPLAY 是预期行为，不该进「需要看的」清单')
  assert.match(m[0], /ERR/)
})

test('分档统计自动收编新档（tally 由 kind 累加，不写死档名）', () => {
  assert.match(SRC, /tally\[/, 'tally 应按 kind 动态累加')
  assert.ok(!/tally = \{[^}]*REPLAY/.test(SRC), 'tally 不该写死档名')
})

test('SPEC 自带 envNote：r.err 分支也判 NOTE（环境态不是本地坏）', () => {
  const m = SRC.match(/else if \(r\.err\)[\s\S]{0,900}?else \{ kind = 'ERR'/)
  assert.ok(m, '应能定位 r.err 分支')
  assert.match(m[0], /s\.envNote && s\.envNote\.test\(m\)/, 'r.err 分支要认 envNote')
  assert.ok(m[0].indexOf('envNote') < m[0].lastIndexOf("kind = 'ERR'"), 'envNote 判定必须排在 ERR 兜底之前')
})

test('SPEC 自带 envNote：ok:false 分支优先于通用词表', () => {
  const i = SRC.indexOf('note = String(r.out.why')
  assert.ok(i > 0, '应能定位 ok:false 分支')
  assert.ok(i > 0, '应能定位 ok:false 分支')
  const seg = SRC.slice(i, i + 1200)
  const ie = seg.indexOf('s.envNote && s.envNote.test(note)')
  const ig = seg.indexOf('未登录|没有|不存在')
  assert.ok(ie > 0, 'ok:false 分支要认 envNote')
  assert.ok(ig > 0 && ie < ig, 'envNote 必须排在通用词表之前（泛词会吞掉/误判真故障）')
})

test('envNote 不许漏进 args（会把判据当参数发给工具）', () => {
  const specs = SRC.match(/\{ op: '[a-z_]+', args: \{[^}]*\}/g) || []
  assert.ok(specs.length > 20, '应能切出 SPEC 项，实际 ' + specs.length)
  const bad = specs.filter(x => /envNote/.test(x))
  assert.deepEqual(bad, [], 'envNote 只能在外层，不能出现在 args 里')
})
