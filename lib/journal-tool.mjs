// lib/journal-tool.mjs —— bili_journal 的读写策略：薄封装 lib/humanity.mjs。
// 日限 2 篇、Asia/Shanghai 日期、BEGIN IMMEDIATE 事务都在 journal.mjs/humanity.mjs 里，这里不重复造。
// 存储沿用现有 notes 表（和 bili_note 同一个账本），不新建库。

export async function journalAction({ h, args }) {
  const action = String(args.action || 'read')

  if (action === 'read' || action === 'list') {
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 10))
    const r = await h.notes(limit)
    return { action, ...r }
  }

  if (action === 'write') {
    const text = String(args.text || '')
    if (!text.trim()) return { ok: false, why: 'text 是空的：手账得写点什么' }
    if (text.length > 4000) return { ok: false, why: `正文 ${text.length} 字，超过 4000 字上限` }
    try {
      return await h.note({ bvid: args.bvid, title: args.title, text, thoughts: args.thoughts })
    } catch (e) {
      // JOURNAL_DAILY_LIMIT 等 Fault 在这转成结构化报错
      return { ok: false, code: e?.code, why: e?.message ?? String(e) }
    }
  }

  return { ok: false, why: `不认识的操作：${action}（可选 read / write / list）` }
}
