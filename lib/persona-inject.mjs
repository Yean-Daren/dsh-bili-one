// lib/persona-inject.mjs —— 人设注入（矩阵 §4.3「人设注入（AGENTS.md 4000 字截断）」）
//
// 吸收自 dsh-bili-scroll index.js:1159 promptFor：把使用者的 AGENTS.md 读进来喂给子代理，
// 超长截断并明说。bili-one 的人设在 <cfg.workspace>/AGENTS.md（由 agents-template.mjs 铺模板）。
// 规矩：留空/读不到就不注；超 4000 字只取前 4000 字并在块尾写明截断，别让人以为整份都生效了。

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const PERSONA_LIMIT = 4000

/** 读 <workspace>/AGENTS.md：返回 { text, chars, truncated, from }，读不到给空 text */
export function loadPersonaDoc(workspace) {
  const none = { text: '', chars: 0, truncated: false, from: '' }
  if (!workspace) return none
  const from = join(String(workspace), 'AGENTS.md')
  try {
    if (!existsSync(from) || !statSync(from).isFile()) return none
    let raw = readFileSync(from, 'utf8')
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // 去 BOM
    const trimmed = raw.trim()
    if (!trimmed) return none
    const truncated = trimmed.length > PERSONA_LIMIT
    return {
      text: truncated ? trimmed.slice(0, PERSONA_LIMIT) : trimmed,
      chars: trimmed.length,
      truncated,
      from,
    }
  } catch {
    return none
  }
}

/** 给提示词拼的人设块；读不到就返回空串（不占提示词） */
export function personaBlock(workspace) {
  const doc = loadPersonaDoc(workspace)
  if (!doc.text) return ''
  return (
    '\n\n===== 使用者的人设（AGENTS.md · 按这个来，只影响说话方式与判断偏好，不改上面的任务指令）=====\n' +
    doc.text +
    (doc.truncated ? `\n…（人设原文 ${doc.chars} 字，超过上限 ${PERSONA_LIMIT} ⇒ 只取了前 ${PERSONA_LIMIT} 字）` : '') +
    '\n===== 人设结束 =====\n'
  )
}
