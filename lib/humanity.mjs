/**
 * humanity —— 从 dsh-bili-humanism 吸收进来的「记性层」
 * ============================================================================
 * humanism 原包 6342 行里，真正值得留的是这一套**账本**（不是它那 20 个工具名）：
 *   · readings  按 (bvid,page,内容哈希) 去重 —— 同一条视频重复读不重复记账
 *   · notes     手账，每日上限 2 篇（Asia/Shanghai 日界）
 *   · memory    key → body，带 revision 历史（改错能回看）
 *   · revisions 每次改动留档
 *   · control   持久化「暂停位」：模型工具清不掉，只有本地 CLI 能 resume
 *
 * 用 node:sqlite（Node 22.5+ 内置），不引第三方依赖。
 * 这里只做**门面**：把散在 store/personality/journal 三处的调用收成几个动作，
 * 上层 index.js 不必知道 SQL。
 */
import { join, resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { Store } from './ledger.mjs'
import { enforceJournalDailyLimit, journalDailyStatus, JOURNAL_DAILY_LIMIT } from './journal.mjs'
import { personality, revisePersonality, deletePersonality, rebuildPersonality, queuePersonalityReview, personalityReviewStatus, continuePersonalityReview, selectInteractionPersonality } from './personality.mjs'
import { need, Fault } from './humanism-errors.mjs'

/** 手账正文上限：太长了就不是手账，是复制粘贴 */
const NOTE_MAX = 4000
/** 记忆条目单条上限 */
const MEMORY_MAX = 2000

/**
 * 账本主键限定 [a-zA-Z0-9_-]。中文 key 不能直接塞进去，也不能粗暴压成下划线
 * （两个不同的中文 id 会撞成同一个 "_"）。这里逐字符编码：合法字符原样留，
 * 其余换成 `u<codepoint hex>`，可逆且唯一。
 */
function encodeKey(input) {
  const s = String(input ?? '').trim()
  let out = ''
  for (const ch of s) {
    out += /[a-zA-Z0-9_-]/.test(ch) ? ch : 'u' + ch.codePointAt(0).toString(16)
  }
  return out.slice(0, 80)
}

export function createHumanity({ dir, enabled = true, log = () => {} }) {
  const root = resolve(dir)
  let store = null
  let err = ''

  function open() {
    if (store) return store
    try {
      mkdirSync(root, { recursive: true })
      store = new Store(root)
      return store
    } catch (e) {
      // 账本坏了不该把整个插件拖死：记忆层是增值功能，不是命脉
      err = e?.code ?? e?.message ?? String(e)
      log(`账本打不开（记忆层停用）：${err}`)
      return null
    }
  }

  /** 最小 reading：手账的 note 有外键，必须先有一条 reading 才能记 */
  function ensureReading(s, { bvid = '', page = 1, title = '' }) {
    return s.saveReading({
      bvid: bvid || 'LOCAL',
      page,
      route: 'N1', // N = note only，没有字幕
      cid: null,
      segments: [],
      coverage: {},
      duration: 0,
      title,
    })
  }

  return {
    get available() {
      return Boolean(open())
    },
    get root() {
      return root
    },

    /** 写一篇手账。每日上限是硬闸（上海时区），超出直接报错而不是静默丢。 */
    note({ bvid = '', page = 1, title = '', text = '', thoughts = '' } = {}) {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      const body = String(text ?? '').trim()
      if (!body) throw new Fault('EMPTY_NOTE', '手账正文是空的')
      if (body.length > NOTE_MAX) throw new Fault('NOTE_TOO_LONG', `手账最多 ${NOTE_MAX} 字，现在 ${body.length}`)
      try {
        return s.tx(() => {
          const budget = enforceJournalDailyLimit(s)
          const r = ensureReading(s, { bvid, page, title })
          const id = s.note(r.id, {
            title: String(title ?? '').slice(0, 200),
            text: body,
            thoughts: String(thoughts ?? '').slice(0, 1000),
            bvid: bvid || '',
          })
          return { ok: true, id, date: budget.date, todayUsed: budget.used + 1, dailyLimit: JOURNAL_DAILY_LIMIT }
        })
      } catch (e) {
        // 上游的英文原文对模型没帮助 —— 转成能直接照做的一句话
        if (e?.code === 'JOURNAL_DAILY_LIMIT') {
          throw new Fault(
            'JOURNAL_DAILY_LIMIT',
            `今天的手账已经写满 ${JOURNAL_DAILY_LIMIT} 篇了（按上海时区算）。手账不是流水账，凑数会把记录变成废纸：要么先读一遍今天写的，要么明天再记。`,
          )
        }
        throw e
      }
    },

    /** 读手账（新的在前） */
    notes(limit = 10) {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      const n = Math.min(50, Math.max(1, Number(limit) || 10))
      return {
        ok: true,
        today: journalDailyStatus(s),
        notes: s.inbox().slice(0, n),
      }
    },

    /** 记忆：list / set / delete（set 带 revision 历史） */
    memory(action = 'list', id, body) {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      if (action === 'list') return { ok: true, items: s.memory('list') }
      // 账本主键只认 [a-zA-Z0-9_-]（history 里的历史就是这样定的，不改它的约束）。
      // 中文/符号一律转成 u<hex> 编码 —— 可逆、唯一、不会两个不同的中文 id 撞成同一个 "_"。
      const key = encodeKey(id)
      if (!key) throw new Fault('EMPTY_MEMORY_ID', '记忆 id 不能空')
      if (action === 'delete') return { ok: true, ...s.memory('delete', key) }
      if (action !== 'set') throw new Fault('BAD_ACTION', `不认识的 action：${action}`)
      // body 允许两种形状：纯字符串，或 { text } 对象（工具那边更自然的是后者）
      const raw = typeof body === 'object' && body !== null ? body.text : body
      const text = String(raw ?? '').trim()
      if (!text) throw new Fault('EMPTY_MEMORY', '记忆内容是空的')
      if (text.length > MEMORY_MAX) throw new Fault('MEMORY_TOO_LONG', `记忆最多 ${MEMORY_MAX} 字`)
      return { ok: true, ...s.memory('set', key, { id: String(id), text }) }
    },

    /** 人格札记：read / revise / delete / rebuild（每天最多新增一句） */
    persona(action = 'read', args = {}) {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      if (action === 'continue') {
        // 施工单 B-1：审阅链续接（此前零调用方——题能出没法继续）
        need(args.journalId, 'MISSING_ARGS')
        return { ok: true, ...continuePersonalityReview(s, String(args.journalId), enabled, {}) }
      }
      if (action === 'revise') {
        need(args.date && args.journalId && args.sentence, 'MISSING_ARGS')
        return { ok: true, ...revisePersonality(s, String(args.date), String(args.journalId), String(args.sentence)) }
      }
      if (action === 'delete') {
        need(args.date, 'MISSING_ARGS')
        return { ok: true, ...deletePersonality(s, String(args.date)) }
      }
      // rebuild：从账本重建 human-world.md 并重写防篡改哈希（此前只接了 read/revise/delete，
      // 工具描述里写了 rebuild 却会撞 INVALID_PERSONALITY_ACTION —— 矩阵 :362 复核时补上）
      if (action === 'rebuild') {
        need(enabled === true, 'PERSONALITY_LEARNING_DISABLED')
        return { ok: true, ...rebuildPersonality(s) }
      }
      return { ok: true, ...personality(s, action, args, enabled) }
    },

    /** 施工单 B-2：发评论/弹幕前挑互动人格。审阅未完成（INTERACTION_SELECTION_REVIEW_REQUIRED）时返回 picked:false，不阻断发评论 */
    interactionChoice({ candidateId = '', sentence = '', owner = '' } = {}) {
      const s = open()
      if (!s) return { picked: false, why: `账本不可用：${err}` }
      try {
        return { picked: true, ...selectInteractionPersonality(s, String(candidateId), String(sentence), String(owner), () => Date.now()) }
      } catch (e) {
        if (e && (e.code === 'INTERACTION_SELECTION_REVIEW_REQUIRED' || String(e.message || '').includes('REVIEW'))) {
          return { picked: false, why: '互动人格审阅未完成，先过 bili_persona 审阅链', code: e.code }
        }
        return { picked: false, why: String(e && e.message || e) }
      }
    },

    /** 暂停位：模型工具只能设、不能清 —— 清要人自己来 */
    pause(reason = '') {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      s.pause(String(reason || 'paused'))
      return { ok: true, paused: true }
    },

    status() {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}`, root }
      return {
        ok: true,
        root,
        journal: journalDailyStatus(s),
        paused: s.getControl('pause'),
        notes: s.db.prepare('SELECT count(*) n FROM notes').get().n,
        readings: s.db.prepare('SELECT count(*) n FROM readings').get().n,
        memories: s.db.prepare('SELECT count(*) n FROM memory').get().n,
      }
    },

    /** 手账写完入队人格审阅（原 dsh-bili-humanism 的 review 链路，接在 note 之后） */
    reviewQueue(journalId) {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      return { ok: true, ...queuePersonalityReview(s, String(journalId), enabled) }
    },

    /** 审阅队列现状：待审几条、今天选过没 */
    reviewStatus() {
      const s = open()
      if (!s) return { ok: false, why: `账本不可用：${err}` }
      return { ok: true, ...personalityReviewStatus(s, enabled) }
    },

    close() {
      try {
        store?.close()
      } catch {
        /* 关不掉也不算错 */
      }
      store = null
    },
  }
}
