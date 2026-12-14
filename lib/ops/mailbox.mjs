// bili-one · ops/mailbox —— §5 信箱五格（inbox/dms/dmlog/replies/atme）
// 换血批次5第二刀：原文自 index.js §5 原样下沉（语义零改），注入式接线照 watch 底模。
// 调用方（index.js）注入：tool / mcpReady / call / simpleCall / trimArrays / msgfeed。
// msgfeed（lib/msgfeed.mjs 工厂）：MCP 不可用时的直连兜底 —— unread/replies/atme 三格不依赖 venv。

export function registerMailbox({ tool, mcpReady, call, simpleCall, trimArrays, msgfeed = null }) {
  // ── 信：别人对你做的事 ────────────────────────────────────────────────
  tool({
    name: 'bili_inbox',
    description: '未读消息总数。一眼看有没有人找你 —— 只报数，不读内容。',
    parameters: {},
    async execute() {
      const ready = await mcpReady()
      if (ready.ok) return call('bili_unread_messages')
      if (msgfeed) return msgfeed.unread()
      return { ok: false, why: ready.why }
    },
  })

  tool({
    name: 'bili_dms',
    description: '私信会话列表。看谁在跟你说话、最后一句是什么。',
    parameters: {
      size: { type: 'number', description: '取几个会话（默认 10）' },
    },
    async execute(args) {
      const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      return call('bili_dm_sessions', { size: Math.min(30, Number(args.size) || 10) })
    },
  })

  tool({
    name: 'bili_dmlog',
    description: '某个会话里的最近私信。要 uid（跟 dms 里给的 talker_id 一致）。',
    parameters: {
      uid: { type: 'number', description: '跟谁的会话（talker_id）' },
      size: { type: 'number', description: '取几条（默认 20）' },
      pages: { type: 'number', description: '往前翻几页（默认 1）' },
    },
        async execute(args) {
      if (!args.uid) return { ok: false, error: '缺 uid：先用 bili_dms 拿会话的 talker_id' }
  const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      return call('bili_dm_recent', {
        talker_id: Number(args.uid) || 0,
        size: Math.min(50, Number(args.size) || 20),
        pages: Math.max(1, Number(args.pages) || 1),
      })
    },
  })

  tool({
    name: 'bili_replies',
    description: '谁回复了我。回消息之前先看这个 —— 别人可能已经在等你一句话。',
    parameters: {
      limit: { type: 'number', description: '最多几条（默认 20，最多 50）' },
    },
    async execute(args) {
      const limit = Math.min(50, Number(args.limit) || 20)
      const ready = await mcpReady()
      if (!ready.ok && !msgfeed) return { ok: false, why: ready.why }
      const r = ready.ok ? await call('bili_received_replies') : await msgfeed.replies(limit)
      return trimArrays(r, { max: limit })
    },
  })

  tool({
    name: 'bili_atme',
    description: '@ 我的、赞我的。比 inbox 具体：这里能看到是谁、在哪条下面。',
    parameters: {
      limit: { type: 'number', description: '最多几条（默认 15，最多 50）' },
      includeLikes: { type: 'boolean', description: '连「赞了我的」一起取（默认只给前 3 条，那部分通常最长）' },
    },
    async execute(args) {
      const limit = Math.min(50, Number(args.limit) || 15)
      const ready = await mcpReady()
      if (!ready.ok && !msgfeed) return { ok: false, why: ready.why }
      const r = ready.ok ? await call('bili_received_at_and_likes') : await msgfeed.atme(limit, Boolean(args.includeLikes))
      const out = trimArrays(r, { max: limit })
      if (out && typeof out === 'object' && Array.isArray(out.likes) && !args.includeLikes) {
        out.likesTotal = out.likes.length
        out.likes = out.likes.slice(0, 3)
        out.likesOmitted = '只给了前 3 条；要全部就传 includeLikes:true'
      }
      return out
    },
  })
}
