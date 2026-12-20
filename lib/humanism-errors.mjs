/**
 * humanism-errors.mjs —— Fault 错误类 + 错误码表：bili-one 的结构化错误语义（吸收自 dsh-bili-humanism）。
 * 为什么存在：让上层能按 code 分支而不是解析中文字符串；文案仍归调用方。
 * 谁调它：lib/bili.mjs、index.js handler 的错误路径。
 */
export class Fault extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}
export function need(condition, code) {
  if (!condition) throw new Fault(code);
}
export function safeError(error) {
  return {
    error: error instanceof Fault ? error.code : "INTERNAL_ERROR",
    message:
      error instanceof Fault
        ? error.message
        : "Operation failed; check local installation and ledger. Raw responses and credentials are withheld.",
    ...(error?.mediaCleanup === "refused_or_failed"
      ? { mediaCleanup: "refused_or_failed" }
      : {}),
  };
}

/** ——— 错误话术分层（矩阵 :198，吸收自 dsh-bili-humanism/src/index.js friendly）———
 * 四层：input（参数没给对）/ act（动作没成功）/ bili（B 站业务回绝）/ network（没走到对面）
 * 作用：同一条错误，先告诉模型「错在哪一层」，再给 hint；agent 不用猜该改参数、该等还是该停手。
 */
export const LAYER_LABELS = Object.freeze({
  input: '输入有问题',
  act: '操作没成功',
  bili: 'B 站那边回了',
  network: '网络没通',
  unknown: '出错了',
})

export class InputError extends Fault {
  constructor(code = 'BAD_REQUEST', message = code) { super(code, message); this.layer = 'input' }
}
export class ActError extends Fault {
  constructor(code = 'RISK_CONTROL', message = code) { super(code, message); this.layer = 'act' }
}
export class BiliError extends Fault {
  constructor(code = 'BILI_ERROR', message = code, bizCode = undefined) { super(code, message); this.layer = 'bili'; if (bizCode !== undefined) this.bizCode = bizCode }
}
export class NetworkError extends Fault {
  constructor(code = 'NETWORK', message = code) { super(code, message); this.layer = 'network' }
}

/** 按错误码归层（码名来自 lib/errcode.mjs 的 CODES）。 */
const CODE_LAYER = Object.freeze({
  BAD_REQUEST: 'input', BAD_CONTENT: 'input', NOT_INSTALLED: 'input', LOGIN_REQUIRED: 'input', CRED_EXPIRED: 'input', FORBIDDEN: 'input', EMPTY_NOTE: 'input', NOTE_TOO_LONG: 'input', EMPTY_MEMORY: 'input', MEMORY_TOO_LONG: 'input', EMPTY_MEMORY_ID: 'input', BAD_ACTION: 'input',
  RISK_CONTROL: 'act', CAPTCHA_REQUIRED: 'act', RATE_LIMITED: 'act', COMMENT_CLOSED: 'act', NOT_READY: 'act',
  NOT_FOUND: 'bili', GONE: 'bili',
  NETWORK: 'network', TIMEOUT: 'network',
})

export function layerOf(error) {
  if (error && typeof error === 'object' && typeof error.layer === 'string') return error.layer
  const raw = error && typeof error === 'object' ? (error.biliCode ?? error.code ?? error.error) : undefined
  const key = typeof raw === 'string' ? raw : ''
  if (CODE_LAYER[key]) return CODE_LAYER[key]
  const name = error?.name || ''
  if (name === 'TypeError' || name === 'SyntaxError') return 'input'
  if (/ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network|fetch failed/i.test(String(error?.message ?? ''))) return 'network'
  return 'unknown'
}

/** 把异常（或 {ok:false} 结果）翻成一句分层的「人话」。原 message 不吞，hint 有就带上。 */
export function friendly(error) {
  const layer = layerOf(error)
  const label = LAYER_LABELS[layer] || LAYER_LABELS.unknown
  const msg = error instanceof Error ? (error.message || error.code || label) : (error && typeof error === 'object' ? String(error.why ?? error.message ?? label) : String(error ?? ''))
  const hint = error && typeof error === 'object' ? (error.hint ?? '') : ''
  const head = `${label}：${msg}`
  return hint ? `${head}（${hint}）` : head
}
