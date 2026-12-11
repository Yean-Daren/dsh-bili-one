// lib/trim.mjs —— 长返回收窄（2026-12-11 施工单：矩阵 §5.3「长文本截断 + 头部保留」）
// ============================================================================
// 病根：一个 op 返回 4 万字，模型一次就吃掉几万 token，而且真正有用的往往只在开头。
//       参考实现（dsh-bili-watch/index.js:95 trimForModel）的做法值得照搬，但那边绑着
//       tuning / videoDir 一整套，这里只取它踩过硬坑的三条规则：
//
//   1. **头部优先**：超限只回开头 head 字，尾行给出全文落盘路径——不是把中间挖掉。
//   2. **JSON 不切半截**：半截 JSON 不能 parse，还会被模型误读成坏 JSON。
//      所以 JSON 类超长时整体落盘、只回一句「去读那个文件」，一个字符都不回。
//   3. **落盘失败就原样返回**：保护是 best-effort，正确性优先。宁可让模型吃满，
//      也不能让它以为「全文已存」结果那个文件根本不存在。
//
// 铁律与 errlog.mjs 一致：本模块绝不抛；路径只从参数来，不读环境变量。
// ============================================================================

import { writeFileSync, mkdirSync } from 'node:fs'
import { join, basename } from 'node:path'

/** 进程内自增，配合时间戳保证同一毫秒内多次落盘不互相覆盖。 */
let SEQ = 0

/** 判断这段文本是不是 JSON 类（对象 / 数组）。先剥掉可能存在的 [source: …] 前缀。 */
export function looksJson(text, jsonMode = false) {
  if (jsonMode) return true
  const bare = String(text ?? '').replace(/^\[source:[^\]]*\]\s*/, '')
  return /^\s*[{[]/.test(bare)
}

/**
 * 把长文本收窄成「够模型判断的一段」。
 *
 * @param {string} text      原始文本
 * @param {object} opts
 * @param {number} opts.cap  超过多少字就收窄（默认 6000）
 * @param {number} opts.head 保留开头多少字（默认 2000）
 * @param {string} opts.tag  落盘文件名前缀（默认 out）
 * @param {string} opts.dir  落盘目录；不传则不落盘，只在超限时按 cap/head 截
 * @param {boolean} opts.jsonMode 强制按 JSON 处理
 * @param {boolean} opts.noPersist 明确不落盘（错误/用法输出）：只说「未落盘」，绝不假装存过
 * @returns {{text: string, trimmed: boolean, file: string|null, originalLength: number}}
 */
export function trimForModel(text, opts = {}) {
  const s = String(text ?? '')
  const cap = Number.isFinite(opts.cap) && opts.cap > 0 ? Math.floor(opts.cap) : 6000
  const head = Number.isFinite(opts.head) && opts.head > 0
    ? Math.min(Math.floor(opts.head), cap)
    : Math.min(2000, cap)
  const dir = opts.dir ? String(opts.dir) : ''
  const noPersist = opts.noPersist === true
  const tag = String(opts.tag || 'out').replace(/[^\w.-]/g, '') || 'out'

  if (s.length <= cap) return { text: s, trimmed: false, file: null, originalLength: s.length }

  // ── 落盘（best-effort） ──────────────────────────────────────────────
  let file = null
  let persistFailed = false
  if (!noPersist && dir) {
    try {
      mkdirSync(dir, { recursive: true })
      const name = `${tag}.${Date.now().toString(36)}${(++SEQ).toString(36)}.txt`
      file = join(dir, name)
      writeFileSync(file, s, 'utf8')
    } catch {
      file = null
      persistFailed = true
    }
  }

  if (persistFailed) {
    // 铁律 3：说了要存却没存成，就不能按「已存」回话；原样返回保正确性。
    return { text: s, trimmed: false, file: null, originalLength: s.length }
  }

  const json = looksJson(s, opts.jsonMode)

  if (json) {
    if (!file) {
      return {
        text: `（全文 ${s.length} 字，超限，本次输出未落盘；下面不给片段——半截 JSON 会被误读成坏 JSON。可换更细的分段参数缩小返回范围。）`,
        trimmed: true,
        file: null,
        originalLength: s.length,
      }
    }
    return {
      text: `（全文 ${s.length} 字，超限，JSON 已整体落盘。不要尝试从下面 parse，用文件读取工具打开：${file}）`,
      trimmed: true,
      file,
      originalLength: s.length,
    }
  }

  // ── 普通长文本：头 + 尾行 ────────────────────────────────────────────
  const headText = s.slice(0, head)
  const tail = file
    ? `\n\n…（全文 ${s.length} 字，上面只回了前 ${head} 字；全文已存：${file}）`
    : `\n\n…（全文 ${s.length} 字，上面只回了前 ${head} 字；本次输出未落盘，可换更细的分段参数缩小返回范围）`

  // 尾段本身也算进 cap：极端情况下（路径特别长 / cap 很小）不能让总长又超出去。
  const budget = Math.max(0, cap - tail.length)
  const body = headText.length > budget ? headText.slice(0, budget) : headText
  return { text: body + tail, trimmed: true, file, originalLength: s.length }
}

/** 给调用方一个稳定可测的文件名解析（测试用，不参与生产路径）。 */
export function outFileName(path) {
  return path ? basename(path) : ''
}
