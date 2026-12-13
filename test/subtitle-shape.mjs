// 字幕段形状 + 评论置顶标识（2026-12-13，glm 内容级验证抓出的两个真 bug）
//
// 发现 1：MCP 路 `bili_subtitle` 的 segments 是 `len(texts)`（int），把 from/to 全丢了。
//         直连路 lib/bili.mjs:257 一直是数组，两条路形状必须一致 —— 否则
//         WATCH_PROMPT 第 3 步「用 segments 时间戳当 at 抽帧」会拿 int 当数组炸。
// 发现 2：`bili_comments` 全列表没有置顶标识，UP 置顶与普通高赞不可区分。
//
// 这两个都在 vendor 桥端（python），没法在 node 里直接调，所以用源码级断言钉死形状，
// 再加一条 py_compile 保证没写坏语法。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const py = readFileSync(join(ROOT, 'vendor/bilibili-mcp/mcp_server.py'), 'utf8')
const idx = readFileSync(join(ROOT, 'index.js'), 'utf8')
// 注释里写着「原来给的是 len(texts)」这类原文说明，不能让它误伤断言 —— 只查真正的代码行。
const pyCode = py.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')

test('字幕：segments 必须是数组，不能退回条数', () => {
  assert.match(pyCode, /"segments":\s*segments/, 'segments 要给数组变量')
  assert.doesNotMatch(pyCode, /"segments":\s*len\(/, '不能再给 len(...) 当条数')
  // 条数另有字段承载，调用方要条数时不用自己数
  assert.match(pyCode, /"n":\s*len\(segments\)/, 'n 字段承载条数')
})

test('字幕：每段保留 from/to/content 三个字段', () => {
  assert.match(py, /"from":\s*item\.get\("from",\s*0\)/)
  assert.match(py, /"to":\s*item\.get\("to",\s*0\)/)
  assert.match(py, /"content":\s*item\.get\("content",\s*""\)/)
})

test('字幕：from 是数字不是字符串（抽帧要拿它做秒）', () => {
  // 只要没套 str()/f-string 就还是原始数字
  assert.doesNotMatch(py, /"from":\s*(str\(|f")/, 'from 不能被转成字符串')
})

test('index.js 兼容段认得 content 字段', () => {
  assert.match(idx, /s\?\.content\s*\?\?\s*s\?\.text/, '两种段字段都要认，否则 MCP 兜底时拼出空串')
})

test('评论：置顶标识 top 是布尔，来自 rpid 对表', () => {
  assert.match(py, /top_rpids\s*=\s*set\(\)/, '要先把置顶 rpid 收进集合')
  assert.match(py, /resp\.get\("top"\)/, 'B 站把置顶单独放 data.top')
  assert.match(py, /"top":\s*int\(r\.get\("rpid",\s*0\)\)\s+in\s+top_rpids/, '评论项要回填布尔 top')
})

test('评论：UP 主置顶（upper.top）也要收', () => {
  assert.match(py, /get\("upper"\)[\s\S]{0,80}get\("top"\)/, 'data.upper.top 是另一处置顶')
})

test('py_compile 通过（改 python 不能写坏语法）', () => {
  const out = execFileSync('python', ['-m', 'py_compile', join(ROOT, 'vendor/bilibili-mcp/mcp_server.py')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  assert.equal(out.trim(), '', 'py_compile 不该有输出')
})
