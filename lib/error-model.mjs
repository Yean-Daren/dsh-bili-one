/**
 * lib/error-model.mjs —— 机器可读错误模型（矩阵 :304）
 * ============================================================================
 * 契约：失败一律带 `{ ok:false, error:{ code, message, hint } }`。
 *   - code 分层（AUTH / RISK / CAPTCHA / RATE / NOT_FOUND / NETWORK / BAD_PARAM /
 *     MISSING / PAID / UNKNOWN），调用方可按类型决定重试/放弃/转人工；
 *   - message 保留原文 why（不改写，排错照抄）；
 *   - hint 是一句可执行的人话建议（查什么/怎么办）。
 * 不改任何旧字段：why / code 等仍在，只在缺 `error` 时补一份结构化对象。
 * 边界：只做分类，不重试、不吞错、不做风控动作。
 * ============================================================================
 */

export const ERROR_CODES = [
  'CAPTCHA', 'AUTH', 'RISK', 'RATE', 'NOT_FOUND', 'NETWORK',
  'BAD_PARAM', 'MISSING', 'PAID', 'UNKNOWN',
]

/** code → hint */
export const ERROR_HINTS = {
  CAPTCHA: '账号需要人工验证：去 B 站 APP 或网页处理一次验证码，停手等人工，不要自动重试',
  AUTH: '哔哩哔哩账号未登录或凭证失效：补登录/cookie 后用 bili_me 验一下',
  RISK: '触发风控或正在退避：等冷却结束再试，别在风控上撞墙',
  RATE: '请求太密：放慢节奏，等一会儿再继续',
  NOT_FOUND: '对象不存在或无权访问：确认 bvid / 参数是否写对',
  NETWORK: '网络层失败：可稍后重试；连续失败先查网络与代理',
  BAD_PARAM: '参数不对：对照返回里的「收的是」或 bili({op:"help"}) 的说明改',
  MISSING: '缺必要参数或本地文件：补上再调',
  PAID: '该内容需要付费/充电/大会员/权限：换一个目标或按需开通',
  UNKNOWN: '未归类的失败：看 message 原文排查',
}

const RULES = [
  ['CAPTCHA', /12015|-105\b|验证码|需要验证|人机验证|captcha/i],
  ['AUTH', /-101\b|未登录|登录失败|登录超时|cookie|凭证|token.*(失效|过期|无效)/i],
  ['RISK', /-412\b|-352\b|-799\b|-509\b|-10403\b|风控|退避|冷却|已停手/i],
  ['RATE', /频繁|太快|每秒|限流|rate.?limit/i],
  ['PAID', /充电|大会员|付费|购买|权限不足|无权|会员专属|仅限大会员/i],
  ['NOT_FOUND', /404|不存在|已删除|找不到|没有找到|not found|no such/i],
  ['NETWORK', /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|fetch failed|网络|超时|socket hang up/i],
  ['BAD_PARAM', /参数|不收|无效|非法|格式|不能为空|空/i],
  ['MISSING', /缺少|没给|需要.*(?:bvid|id|url|文件|路径)|请提供|unsupported file/i],
]

/** 文本 → code（永不抛） */
export function errorCodeOf(why) {
  const s = String(why ?? '')
  if (!s) return 'UNKNOWN'
  for (const [code, re] of RULES) if (re.test(s)) return code
  return 'UNKNOWN'
}

/** 文本 → 结构化 error（永不抛） */
export function modelError(why, explicitCode) {
  const message = String(why ?? '失败')
  const code = explicitCode && ERROR_CODES.includes(explicitCode)
    ? explicitCode
    : explicitCode && /^[A-Z_]+$/.test(explicitCode)
      ? explicitCode
      : errorCodeOf(message)
  const hint = ERROR_HINTS[code] ?? ERROR_HINTS.UNKNOWN
  return { code, message, hint }
}

/**
 * 给失败结果补 error 字段；已有 error 或成功结果原样返回（不重复包装）。
 * 非对象 / null 原样返回（永不抛）。
 */
export function withErrorModel(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result
  if (result.ok !== false) return result
  // 已有 error 字段（不管是对象还是字符串，例如宿主/父级校验拦截留下的 'error' 文本）一律不覆盖
  if (result.error !== undefined && result.error !== null) return result
  const why = result.why ?? result.message ?? '失败'
  const explicit = typeof result.code === 'string' ? result.code : undefined
  try {
    return { ...result, error: modelError(why, explicit) }
  } catch {
    return result
  }
}
