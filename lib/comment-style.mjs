/**
 * lib/comment-style.mjs —— 评论口吻轮盘（矩阵 :123，吸收自 dsh-bili-subagent index.js:108-118）
 *
 * 七种口吻轮着来，避免每条评论一个调门。与参考实现唯一差别：
 * 参考用 Math.random() 抽（同一条可能连着抽中同一种），这里改成**落盘游标轮转**：
 * 每次 next() 返回当前口吻并把游标推进一格，跨进程、跨轮次都能接着走。
 *
 * 口吻列表可配（设置 commentStyles，每行一句；空=内置七句）：
 *   const wheel = makeStyleWheel({ file: join(paths.dir, 'comment-style.json'), styles: () => cfg.commentStyles })
 *   wheel.next()  → { index, style, hint: '这一轮可以这么起头：…' }
 *   wheel.peek()  → 同上但不推进游标
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 七种口吻（原文照抄参考实现，不下判断改词） */
export const COMMENT_STYLES = [
  '像刚想到一件事，先说结论再补为啥',
  '带点自嘲，顺手提个自己的糗事',
  '只夸一处具体的，不多解释',
  '反问一句，把话头留给别人',
  '补个自己的例子（真事或假设都行）',
  '只说半句，留个钩子',
  '像跟熟人随口一提，不用力',
]

/** 把设置里的口吻文本解析成列表：每行一句；空/全空=内置七句；最多 50 句 */
export function parseStyles(text) {
  if (Array.isArray(text)) {
    const a = text.map((x) => String(x ?? '').trim()).filter(Boolean)
    if (a.length) return a.slice(0, 50)
    return COMMENT_STYLES
  }
  if (typeof text === 'string' && text.trim()) {
    const a = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    if (a.length) return a.slice(0, 50)
  }
  return COMMENT_STYLES
}

/** 按序号取口吻（负数 / 越界都安全折回；styles 可传自定义列表或文本） */
export function styleAt(i, styles = COMMENT_STYLES) {
  const list = parseStyles(styles)
  const n = list.length
  const k = ((Number(i) || 0) % n + n) % n
  return list[k]
}

/** 拼成给模型看的一句提示 */
export function styleHint(style) {
  return `这一轮可以这么起头：${style}`
}

/**
 * 口吻轮盘：游标落盘在 file（JSON { index }），文件不存在/坏了从 0 开始。
 * 写盘失败不影响返回值（内存里的游标照走）。
 */
export function makeStyleWheel({ file, start = 0, styles } = {}) {
  const resolve = () => parseStyles(typeof styles === 'function' ? styles() : styles)
  let n0 = resolve().length
  let idx = ((Number(start) || 0) % n0 + n0) % n0
  if (file) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'))
      if (Number.isInteger(j?.index)) idx = ((j.index % n0) + n0) % n0
    } catch { /* 没文件 / 坏文件：从 start 起 */ }
  }
  const peek = () => {
    const list = resolve()
    const n = list.length
    const i = ((idx % n) + n) % n
    const style = list[i]
    return { index: i, style, hint: styleHint(style) }
  }
  const next = () => {
    const out = peek()
    const n = resolve().length
    idx = (out.index + 1) % n
    if (file) {
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, JSON.stringify({ index: idx, updatedAt: new Date().toISOString() }))
      } catch { /* 写盘失败：游标退回内存态 */ }
    }
    return out
  }
  return { peek, next, get size() { return resolve().length } }
}
