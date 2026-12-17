/**
 * test/comment-style.mjs —— 评论口吻轮盘（矩阵 :123）
 * node --test test/comment-style.mjs
 * 纯本地（临时目录），末尾两条读 index.js 源码钉「产品真的调了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { COMMENT_STYLES, styleAt, styleHint, makeStyleWheel } from '../lib/comment-style.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const INDEX = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')

test('COMMENT_STYLES：七种口吻，全非空不重复', () => {
  assert.equal(COMMENT_STYLES.length, 7)
  for (const s of COMMENT_STYLES) assert.ok(typeof s === 'string' && s.trim().length > 0)
  assert.equal(new Set(COMMENT_STYLES).size, 7)
})

test('styleAt：越界 / 负数都安全折回', () => {
  assert.equal(styleAt(0), COMMENT_STYLES[0])
  assert.equal(styleAt(7), COMMENT_STYLES[0])
  assert.equal(styleAt(-1), COMMENT_STYLES[6])
  assert.equal(styleAt(undefined), COMMENT_STYLES[0])
})

test('styleHint：这一轮可以这么起头：<口吻>', () => {
  assert.equal(styleHint(COMMENT_STYLES[2]), `这一轮可以这么起头：${COMMENT_STYLES[2]}`)
})

test('makeStyleWheel：next 轮转七格后回到原点，peek 不推进', () => {
  const w = makeStyleWheel({})
  const first = w.next()
  assert.deepEqual(first, { index: 0, style: COMMENT_STYLES[0], hint: styleHint(COMMENT_STYLES[0]) })
  assert.equal(w.peek().index, 1) // next 已推进一格，peek 读到的是下一格
  assert.equal(w.peek().index, 1)
  for (let i = 1; i < 7; i++) assert.equal(w.next().index, i)
  assert.equal(w.next().index, 0)
})

test('makeStyleWheel：游标落盘，跨实例接着走', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-style-'))
  try {
    const file = join(dir, 'comment-style.json')
    const a = makeStyleWheel({ file })
    a.next(); a.next(); a.next()            // 0,1,2 → 游标到 3
    const b = makeStyleWheel({ file })
    assert.equal(b.peek().index, 3)
    assert.equal(b.next().index, 3)
    const c = makeStyleWheel({ file })
    assert.equal(c.peek().index, 4)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeStyleWheel：文件损坏从 start 起，写盘失败不影响返回值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-style-'))
  try {
    const bad = join(dir, 'bad.json')
    writeBad(bad)
    const w = makeStyleWheel({ file: bad, start: 5 })
    assert.equal(w.next().index, 5)
    // 路径是个目录 → 写盘失败，内存游标照走
    const w2 = makeStyleWheel({ file: dir, start: 1 })
    assert.equal(w2.next().index, 1)
    assert.equal(w2.next().index, 2)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
import { writeFileSync } from 'node:fs'
function writeBad(f) { writeFileSync(f, '{not json') }

test('产品接线：index.js import makeStyleWheel、建了 styleWheel 单例（落盘基名 comment-style.json）', () => {
  assert.match(INDEX, /import \{ makeStyleWheel \} from '\.\/lib\/comment-style\.mjs'/)
  assert.match(INDEX, /const styleWheel = makeStyleWheel\(\{ file: join\(CRED_BASE, 'comment-style\.json'\) \}\)/)
})

test('产品接线：bili_comments 的返回包装里真的调了 styleWheel.next()，结果是 styleHint 字段', () => {
  const i = INDEX.indexOf("name: 'bili_comments'")
  assert.ok(i > 0)
  const seg = INDEX.slice(i, i + 4000)
  assert.match(seg, /styleHint:\s*styleWheel\.next\(\)/)
  const j = INDEX.indexOf('styleHint: styleWheel.next()')
  const k = INDEX.indexOf('const withAxes = (data) =>')
  assert.ok(k > i && j > k && j - k < 1500, 'styleHint 必须在 withAxes 包装里（三条返回路径都吃得到）')
})
