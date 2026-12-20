/**
 * lib/traffic.mjs —— 写操作闸门
 * ============================================================================
 * 这是老插件 `tools/lib/traffic.mjs`（215 行）里最值钱的那部分的提炼。
 * B站 的写接口（评论/私信/动态）有三类坑，光靠"别发太快"是防不住的：
 *
 *   ① **重复提交**：网络超时了你以为没发出去，再发一次 → 同一条评论两遍。
 *      → 用「写指纹」：url + 规范化后的 body 去掉 csrf/wts/rnd/timestamp 等
 *        每次都会变的字段，得到同一个 id；同一 id 已提交过就直接拦。
 *   ② **风控**：-352 / -799 / 12015 / 12051。撞一次就该退避，而不是更用力。
 *      → 指数退避，封顶 30 分钟；撞到「要验证码」这种就直接转人工。
 *   ③ **结果不确定**：请求发出去了但没收到正常响应 —— 这时候**不许自动重发**，
 *      必须回读核查（`resolve(id, 'confirmed'|'not-sent')`）。
 *
 * 老实现还有跨进程文件锁（open 'wx' + pid 存活检测）。新插件是单进程，
 * 不需要跨进程锁；但状态照旧落盘，重启后预算和指纹都还在。
 * ============================================================================
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * 默认预算 —— **照抄 whale**（tools/lib/config.mjs:29 与 tools/lib/traffic.mjs:7 一致），
 * 一个数都不自己发明。whale 跑了这么久没被 B站 收拾，就是这套值的功劳：
 *
 *   writeGapSec 120  两次「写」之间至少两分钟
 *   writeHourly 12   每小时最多 12 次写
 *   writeDaily  30   每天最多 30 次写
 *   dmGapSec    60   私信单独一套（允许调到 0，主人要求过「私信冷却不要」）
 *   minGapMs    1500 任意两次请求的安全间隔
 *
 * ⚠️ whale 的闸对**所有非 GET 请求**生效（点赞/收藏/投币也算一次写），
 *    不是只管发言。这里保持一致 —— 宁可慢，不要被封。
 *    唯一例外照抄 whale：`/reply/del` 撤回跳过写间隔（删错了得能立刻删）。
 */
export const LIMITS = {
  minGapMs: 1500, // 任意两次请求的最小间隔
  writeGapSec: 120, // 两次「写」之间至少隔这么久
  dmGapSec: 60, // 私信间隔（可调到 0）
  writeHourly: 12,
  writeDaily: 30,
  readHourly: 600,
  readDaily: 3000,
  maxFingerprints: 2000,
}

/** 这些字段每次都不一样，算指纹时必须剔除，否则永远算不出同一个 id */
const VOLATILE_FIELDS = new Set([
  'csrf',
  'csrf_token',
  'wts',
  'w_rid',
  'rnd',
  'timestamp',
  'msg[timestamp]',
  'msg[dev_id]',
])

/** 风控类错误码：撞上就该退避 */
export const BAN_CODES = new Set([-412, -352, -351, -799, -509, -10403])

/** 需要人工介入的码：不要自动重试，直接停手等人 */
export const MANUAL_CODES = new Set([12015, 12014, -105, -101])

/** B站 code → 人话 */
export const CODE_HINTS = {
  0: '成功',
  '-101': '未登录（SESSDATA 失效了，去扫码/填 Cookie）',
  '-111': 'CSRF 校验失败（bili_jct 和 SESSDATA 不是同一个账号）',
  '-400': '参数错',
  '-352': '风控拦了（等一会儿，别连着发）',
  '-351': '风控校验没过（等一会儿，别连着发）',
  '-799': '请求太频繁',
  '-509': '请求过多被限流',
  10031: '操作太快',
  12014: '账号有风险提示 —— 只能人工去 B站 核实处理一次',
  12015: '需要验证码 —— 只能人工去 B站 处理一次',
  12051: '疑似刷屏',
  12002: '评论区已关闭',
  1003212: '弹幕超长',
}

export function explainCode(code, message) {
  const hint = CODE_HINTS[code] ?? CODE_HINTS[String(code)]
  const raw = message ? `（B站原文：${message}）` : ''
  return hint ? `${hint}${raw}` : `B站 code=${code}${raw}`
}

export class TrafficError extends Error {
  constructor(message, { code, uncertain = false, id } = {}) {
    super(message)
    this.name = 'TrafficError'
    this.code = code
    this.uncertain = uncertain
    this.id = id
  }
}

const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex')

/** 把 url + body 压成一个稳定的指纹 id（去掉每次都会变的字段） */
export function fingerprint(url, body) {
  const parts = []
  try {
    const u = new URL(url, 'https://api.bilibili.com')
    const keys = [...u.searchParams.keys()].filter((k) => !VOLATILE_FIELDS.has(k)).sort()
    parts.push(u.origin + u.pathname)
    for (const k of keys) parts.push(`${k}=${u.searchParams.get(k)}`)
  } catch {
    parts.push(String(url))
  }
  if (body && typeof body === 'object') {
    const entries = []
    for (const [k, v] of Object.entries(body)) {
      if (VOLATILE_FIELDS.has(k)) continue
      entries.push(`${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    }
    entries.sort()
    parts.push(...entries)
  } else if (body) {
    parts.push(String(body))
  }
  return sha256(parts.join('&')).slice(0, 32)
}

/**
 * 写闸。一个实例管一个账号（按 SESSDATA 分桶，换号自动重置预算）。
 */
// 状态文件格式版本。和 write-guard 的 PROTOCOL_VERSION 不是一回事：
// 那个管「调用方与本进程的判据是否同代」，这个管「这个 traffic.json 是不是这版能读的」。
// 版本对不上时**绝不能退回 empty()** —— 那等于把当天额度、退避、指纹全清零，闸门就开了。
export const STATE_PROTOCOL = 2

export function createTrafficGuard({ file, settings = LIMITS, now = () => Date.now() }) {
  const L = { ...LIMITS, ...settings }
  let state = load()

  function load() {
    // 文件读不动/JSON 坏了 → 当成首次运行（tmp+rename 保证原子，坏文件基本不会出现）。
    let raw
    try {
      if (!existsSync(file)) return empty()
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return empty()
    }
    if (!raw || typeof raw !== 'object' || raw.v !== 1) return empty()
    // 但**版本不符是可预期的运维状态，必须炸出来**：这一段刻意留在 try 外面，
    // 否则会被上面的 catch 吞掉、悄悄退回 empty() —— 那等于把额度/退避/指纹清零。
    if (raw.protocol === undefined) return { ...raw, protocol: STATE_PROTOCOL } // 老文件：认，账接着算
    if (Number(raw.protocol) !== STATE_PROTOCOL) {
      throw new TrafficError(
        `写闸状态文件格式不符：文件 v${raw.protocol}，本进程要 v${STATE_PROTOCOL}（别删文件，先对版本）`,
        { code: 'state-version' },
      )
    }
    return raw
  }

  function empty() {
    return {
      v: 1,
      protocol: STATE_PROTOCOL,
      account: '', // sha256(sessdata) 前 16 位
      day: '',
      hour: '',
      writeDay: 0,
      writeHour: 0,
      readDay: 0,
      readHour: 0,
      lastWriteAt: 0,
      lastDmAt: 0,
      lastAnyAt: 0,
      streak: 0, // 连续撞风控次数
      coolUntil: 0, // 退避到什么时候
      manual: '', // 非空 = 停手等人（写原因）
      prints: {}, // fingerprint → { at, status: 'sent'|'pending' }
      printsAt: {},
    }
  }

  function save() {
    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      writeFileSync(tmp, JSON.stringify(state), 'utf8')
      renameSync(tmp, file)
    } catch {
      /* 状态写不进去不该让业务挂掉 */
    }
  }

  function rollClock() {
    const t = now()
    const d = new Date(t)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const hour = `${day}T${String(d.getHours()).padStart(2, '0')}`
    if (state.day !== day) {
      state.day = day
      state.writeDay = 0
      state.readDay = 0
    }
    if (state.hour !== hour) {
      state.hour = hour
      state.writeHour = 0
      state.readHour = 0
    }
  }

  /** 换账号就把预算清零（不然新号继承旧号已用的额度） */
  function bindAccount(sessdata) {
    const acc = sessdata ? sha256(sessdata).slice(0, 16) : ''
    if (state.account && acc && state.account !== acc) {
      state = { ...empty(), account: acc }
      save()
    } else if (acc) {
      state.account = acc
    }
    return state.account
  }

  function assertNotBlocked() {
    const t = now()
    if (state.manual) {
      throw new TrafficError(`已停手，等人处理：${state.manual}`, { code: 'manual' })
    }
    if (state.coolUntil > t) {
      const left = Math.ceil((state.coolUntil - t) / 60000)
      throw new TrafficError(`正在退避（还剩约 ${left} 分钟），别在风控上撞墙`, { code: 'cooling' })
    }
  }

  /**
   * 写之前先过这道闸。
   * @returns {string} 指纹 id —— 提交后要拿它 `markSent(id)` 或 `resolve(id, …)`
   */
  function beforeWrite({ url, body, kind = 'write', allowRepeat = false }) {
    rollClock()
    assertNotBlocked()
    const t = now()
    const isDm = kind === 'dm'
    const isDel = kind === 'del' // 撤回照 whale 的做法豁免写间隔
    const gapMs = (isDm ? L.dmGapSec : L.writeGapSec) * 1000
    const last = isDm ? state.lastDmAt : state.lastWriteAt

    // ① 幂等：同一件事已经提交过就不再发
    const id = fingerprint(url, body)
    const prev = state.prints[id]
    if (prev) {
      if (prev.status === 'sent') {
        // 停止类（stop/pause）天然幂等：再停一次的结果就是「已经停了」，
        // 报错只会让模型以为没停成、转而重试或换别的招 —— 放行，让下层照常回。
        if (allowRepeat) return id
        throw new TrafficError('相同操作已经发过一遍了，不重复发', { id })
      }
      // pending = 上次发了但结果不确定
      throw new TrafficError(
        '这条上次发出去了但没确认结果，先回读核查再决定（自动重发会把同一条发两遍）',
        { id, uncertain: true },
      )
    }

    // ② 预算（whale 同款：所有写共用一份额度）
    if (state.writeDay >= L.writeDaily) {
      throw new TrafficError(`今天的发言额度用完了（${L.writeDaily} 条）`, { code: 'quota' })
    }
    if (state.writeHour >= L.writeHourly) {
      throw new TrafficError(`这一小时的发言额度用完了（${L.writeHourly} 条）`, { code: 'quota' })
    }
    // ③ 间隔（撤回豁免 —— 删错了得能立刻删，whale 也这么干）
    if (!isDel && last && t - last < gapMs) {
      const left = Math.ceil((gapMs - (t - last)) / 1000)
      throw new TrafficError(`太快了，等 ${left} 秒`, { code: 'gap' })
    }
    if (state.lastAnyAt && t - state.lastAnyAt < L.minGapMs) {
      throw new TrafficError('请求太密了', { code: 'gap' })
    }

    state.prints[id] = { at: t, status: 'pending' }
    state.printsAt[id] = t
    state.writeDay += 1
    state.writeHour += 1
    state.lastWriteAt = t
    if (isDm) state.lastDmAt = t
    state.lastAnyAt = t
    prune()
    save()
    return id
  }

  /** 请求明确成功 → 记为 sent */
  function markSent(id) {
    if (state.prints[id]) state.prints[id].status = 'sent'
    state.streak = 0
    state.coolUntil = 0
    save()
  }

  /**
   * 结果不确定 → 保持 pending，并标记为"不许自动重发"。
   * 只有回读确认后调 resolve() 才能清掉。
   */
  function markUncertain(id) {
    if (state.prints[id]) state.prints[id].status = 'pending'
    save()
  }

  /** 回读核查之后手工结案 */
  function resolve(id, result) {
    if (!id) return
    if (result === 'confirmed') state.prints[id] = { at: now(), status: 'sent' }
    else delete state.prints[id]
    delete state.printsAt[id]
    save()
  }

  /** 撞风控 → 指数退避；撞到要验证码 → 停手等人 */
  function penalize(code, message) {
    if (MANUAL_CODES.has(code)) {
      state.manual = explainCode(code, message)
      save()
      return
    }
    if (BAN_CODES.has(code)) {
      state.streak += 1
      const mins = Math.min(30, 5 * 2 ** (state.streak - 1))
      state.coolUntil = now() + mins * 60_000
      save()
    }
  }

  /** 人工解除停手 */
  function resume() {
    state.manual = ''
    state.streak = 0
    state.coolUntil = 0
    save()
  }

  function prune() {
    const keys = Object.keys(state.prints)
    if (keys.length <= L.maxFingerprints) return
    keys
      .sort((a, b) => (state.prints[a]?.at ?? 0) - (state.prints[b]?.at ?? 0))
      .slice(0, keys.length - L.maxFingerprints)
      .forEach((k) => {
        delete state.prints[k]
        delete state.printsAt[k]
      })
  }

  /** 读操作也记一笔（预算比写宽松得多，但也有上限） */
  function noteRead() {
    rollClock()
    state.readDay += 1
    state.readHour += 1
    state.lastAnyAt = now()
    save()
  }

  function status() {
    rollClock()
    const t = now()
    return {
      account: state.account,
      writeDay: state.writeDay,
      writeHour: state.writeHour,
      writeDayMax: L.writeDaily,
      writeHourMax: L.writeHourly,
      readDay: state.readDay,
      readHour: state.readHour,
      streak: state.streak,
      // 给 bili_quota 用：还剩多少、下次什么时候能写
      writeGapSec: L.writeGapSec,
      dmGapSec: L.dmGapSec,
      lastWriteAt: state.lastWriteAt || 0,
      nextWriteIn: state.lastWriteAt
        ? Math.max(0, Math.ceil((state.lastWriteAt + L.writeGapSec * 1000 - t) / 1000))
        : 0,
      coolingFor: Math.max(0, Math.ceil((state.coolUntil - t) / 1000)),
      manual: state.manual,
      pending: Object.values(state.prints).filter((p) => p?.status === 'pending').length,
    }
  }

  return {
    bindAccount,
    beforeWrite,
    markSent,
    markUncertain,
    resolve,
    penalize,
    resume,
    noteRead,
    status,
    limits: L,
  }
}
