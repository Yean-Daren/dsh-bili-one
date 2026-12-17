// lib/agents-template.mjs —— 工作区 AGENTS.md 模板（矩阵 §4.5「AGENTS.md 模板（没有才写，不覆盖）」）
//
// 为什么要这样：写人设的人不知道该写什么格式，给一份能直接改的骨架。
// 规矩只有一条（跟 pond index.js:3328 一致）：**文件已存在就一个字都不碰**——
// 里面可能是人自己写的人设，覆盖了就是灾难。所以先看 existsSync，再写。
//
// 与 lib/personality.mjs 的 linkPersonality 不冲突：那条是在文件末尾追加一段
// 带标记的「人格参考」块（幂等）；这边只负责「文件不存在时先落一份骨架」。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const AGENTS_TEMPLATE = `# 我是谁（人设）

> 这份文件会被**整份读进**提示词。写得越具体，挑出来的内容越像你会看的。
> 格式无所谓（普通 markdown），下面每一节都可以改、删、加、调换顺序。

## 我是谁

（例：我在做 B站/工具类内容，平时主要看工程实现、踩坑复盘这一类。）

## 我关心什么

- 主题 A（例：AI 工具、插件开发、本地部署）
- 主题 B（例：后端架构、性能优化）

## 我不关心什么

- 纯娱乐、标题党、蹭热度
- 只念 PPT / 复读文档、没有自己内容的
- 保姆级入门教程

## 判断值得看的标准

- 有实操、有源码仓库、有可复现数据的，优先
- 讲清「踩了什么坑、为什么这么设计」的复盘，优先
- 观点类要能自圆其说，不要只喊口号

## 说话口吻

（例：别用感叹号，别用「家人们」这类词，直接给结论。）
`

/**
 * 没有才写，不覆盖。
 * @returns {{ok:boolean, path:string, created?:boolean, exists?:boolean, error?:string}}
 */
export function ensureAgentsTemplate(file) {
  const path = String(file ?? '').trim()
  if (!path) return { ok: false, path: '', error: '没给 AGENTS.md 的路径' }
  if (existsSync(path)) {
    return { ok: false, exists: true, path, error: '工作区里已经有 AGENTS.md 了（不会覆盖）' }
  }
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, AGENTS_TEMPLATE, 'utf8')
    return { ok: true, path, created: true }
  } catch (e) {
    return { ok: false, path, error: String(e?.message ?? e) }
  }
}

/** 给测试用：把文件读回来（读不到就 null） */
export function readAgentsFile(file) {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}
