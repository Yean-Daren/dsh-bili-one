import { layerOf, friendly } from './humanism-errors.mjs'

// 错误码分层：把散落的 `{ok:false, why:"一句中文"}` 归一成可判断的类型。
//
// 起因：93 个返回点各写各的 why，模型读到「评论失败」不知道下一步该重试、
// 该等冷却、还是该换条路。判断成本全落在提示词里 —— 这就是 X3 那条毛病
// 在错误处理上的翻版：结论没有可核验的落点。
//
// 这一层不改任何既有字段（why/hint 原样保留），只**补**三个：
//   code       稳定的机器可读码（OK 之外的都算失败）
//   retryable  同参数重来一次有没有意义（false 时重试只会浪费配额）
//   hint       人手/模型都能读的下一步建议（原来没 hint 才补）
//
// 同参数重试 vs 换参数：retryable 只说「同参数」，换参数是调用方的事。

/** 码表。`retryable` 是「同参数重试是否有意义」，`hint` 是默认建议。 */
export const CODES = Object.freeze({
  // —— 鉴权 / 账号 ——
  LOGIN_REQUIRED: { retryable: false, hint: '先调 bili_login_start 拿二维码，扫完用 bili_login_poll 收凭证' },
  CRED_EXPIRED: { retryable: false, hint: 'SESSDATA 过期了，重新扫码' },
  FORBIDDEN: { retryable: false, hint: '这个账号没有该操作的权限，换账号或放弃' },

  // —— 风控 / 频控 ——
  RISK_CONTROL: { retryable: false, hint: '触发风控校验：停手，等冷却（分钟级）再试，别换参数硬顶' },
  RATE_LIMITED: { retryable: true, hint: '太频繁：退避一段时间（秒级到分钟级）再重试' },
  CAPTCHA_REQUIRED: { retryable: false, hint: '需要人工过验证码，自动流程到此为止' },

  // —— 内容 / 参数 ——
  BAD_CONTENT: { retryable: false, hint: '内容本身不合法（空、过短、含被拦词），改内容再发' },
  BAD_REQUEST: { retryable: false, hint: '参数不对，照 why 里的字段改' },
  COMMENT_CLOSED: { retryable: false, hint: '该稿件关闭了评论区，换目标' },

  // —— 目标不存在 / 不可见 ——
  NOT_FOUND: { retryable: false, hint: '目标不存在或已删除，换目标' },
  NOT_READY: { retryable: true, hint: '稿件审核中/未就绪，过一阵再看' },
  GONE: { retryable: false, hint: '目标已消失（可能已删），无需再操作' },

  // —— 本地 / 环境 ——
  NOT_INSTALLED: { retryable: false, hint: '先跑 bili_setup 铺 mcp_server.py 并建 venv' },
  TIMEOUT: { retryable: true, hint: '超时：先确认上一次有没有真的落地，再决定要不要重试' },
  NETWORK: { retryable: true, hint: '网络问题：稍后重试' },
  UNKNOWN: { retryable: false, hint: '未分类错误：看 why 原文，别盲试' },
})

/** B 站业务码 → 码名。只收真会撞上的那些，别铺满。 */
export const BIZ_CODES = Object.freeze({
  '-101': 'LOGIN_REQUIRED',
  '-400': 'BAD_REQUEST',
  '-403': 'FORBIDDEN',
  '-412': 'RATE_LIMITED',
  '-509': 'RATE_LIMITED',
  '-352': 'RISK_CONTROL',
  '-799': 'RATE_LIMITED',
  12002: 'BAD_CONTENT',
  12015: 'CAPTCHA_REQUIRED',
  12051: 'RATE_LIMITED',
  12061: 'COMMENT_CLOSED',
  22015: 'NOT_FOUND',
  22016: 'NOT_FOUND',
  62002: 'NOT_FOUND',
  62004: 'NOT_READY',
  62012: 'NOT_READY',
})

/** 关键词兜底：没有 code 时按文案猜。顺序有意义，先具体后笼统。 */
const KEYWORDS = [
  [/未登录|还没登录|没登录|SESSDATA.*(?:过期|失效)|登录失效/i, 'CRED_EXPIRED'],
  [/风控|校验失败|风险控制|-352/i, 'RISK_CONTROL'],
  [/验证码|captcha|人机/i, 'CAPTCHA_REQUIRED'],
  [/频繁|太快|冷却|限流|rate.?limit|-412|-509/i, 'RATE_LIMITED'],
  [/评论区.*(?:关闭|关闭了)|禁止评论/i, 'COMMENT_CLOSED'],
  [/内容.*(?:为空|过短|不合法)|不能为空|空的/i, 'BAD_CONTENT'],
  [/不存在|已删除|找不到|不可见|失效/i, 'NOT_FOUND'],
  [/审核中|未就绪|还没好/i, 'NOT_READY'],
  [/还没装|未安装|没找到.*python|venv/i, 'NOT_INSTALLED'],
  [/超时|timeout|ETIMEDOUT/i, 'TIMEOUT'],
  [/ENOTFOUND|ECONNRESET|ECONNREFUSED|网络|fetch failed|EAI_AGAIN/i, 'NETWORK'],
  [/权限|无权|forbidden/i, 'FORBIDDEN'],
]

/** 从对象里抠出可能是业务码的字段。 */
function pickCode(o) {
  for (const k of ['code', 'errno', 'errCode', 'status']) {
    const v = o?.[k]
    if (v === undefined || v === null || v === '') continue
    if (typeof v === 'number' && v !== 0) return v
    if (typeof v === 'string' && v !== '0' && v !== '') return v
  }
  return undefined
}

/**
 * 判一个错误对象该归哪一类。不抛错，任何输入都返回一个码名。
 * @param {unknown} input 错误对象 / 字符串 / 任意
 * @returns {string} 码名（必在 CODES 里）
 */
export function codeOf(input) {
  if (input === null || input === undefined) return 'UNKNOWN'
  if (typeof input === 'string') return fromText(input)
  if (typeof input !== 'object') return fromText(String(input))

  const c = pickCode(input)
  if (c !== undefined) {
    const hit = BIZ_CODES[String(c)]
    if (hit) return hit
  }
  const text = [input.why, input.message, input.msg, input.error, input.detail, input.hint]
    .filter((x) => typeof x === 'string' && x)
    .join(' ')
  return fromText(text)
}

/** 纯文本 → 码名。 */
export function fromText(text) {
  const s = String(text ?? '')
  if (!s) return 'UNKNOWN'
  // 文案里嵌着业务码（`code=-101`、`（-352）`）时优先认码
  const m = s.match(/-?\b(101|400|403|412|509|352|799|12002|12015|12051|12061|22015|22016|62002|62004|62012)\b/)
  if (m) {
    const key = m[1]
    const hit = BIZ_CODES[key] ?? BIZ_CODES[`-${key}`]
    if (hit) return hit
  }
  for (const [re, name] of KEYWORDS) if (re.test(s)) return name
  return 'UNKNOWN'
}

/**
 * 给一个工具返回值补错误分层。**只补字段，不改已有值**。
 * - 成功（ok 非 false）原样返回，不加噪音字段
 * - 失败但已带 code 且码表认识 → 只补 retryable/hint
 * - 失败且无 code → 补 code/retryable/hint
 * - 非对象（字符串/数组/null）原样返回
 * @param {any} r 工具返回值
 * @returns {any}
 */
export function classifyResult(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return r
  // 只有明确 ok:false 或带非零业务码才算失败；其余保持原样
  const failed = r.ok === false || (r.ok === undefined && r.code !== undefined && Number(r.code) !== 0)
  if (!failed) return r

  const name = codeOf(r)
  const meta = CODES[name] ?? CODES.UNKNOWN
  const out = { ...r, code: name, retryable: meta.retryable, layer: layerOf({ code: name }) }
  if (!out.hint) out.hint = meta.hint
  return out
}

/** 给异常补分类（供 catch 分支用），返回可抛的新 Error 字段。 */
export function classifyError(e) {
  const name = codeOf(e)
  const meta = CODES[name] ?? CODES.UNKNOWN
  const why = e?.message ?? String(e)
  const layer = layerOf(e?.layer ? e : { ...(e && typeof e === 'object' ? e : {}), code: name })
  return { code: name, retryable: meta.retryable, hint: meta.hint, why, layer, friendly: friendly({ layer, message: why, hint: meta.hint }) }
}
