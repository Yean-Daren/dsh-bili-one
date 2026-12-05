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
