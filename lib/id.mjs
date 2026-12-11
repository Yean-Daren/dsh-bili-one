/**
 * B 站 ID 统一口径：**一律字符串**。
 *
 * 为什么不能过 Number：rpid / oid / dynamic_id 有 20 位
 * （例 `90071992547409931234`），超 `Number.MAX_SAFE_INTEGER`（9007199254740991）
 * 之后 `Number()` 静默丢精度，拿到的就是**另一个 ID**——
 * 表现出来不是报错，而是「明明发出去了，回读说没找到」，最难查的那种。
 *
 * 数字输入只在**安全整数**范围内才接受转换；超范围的数字说明上游已经丢过精度，
 * 无法还原，这里返回空串，让调用方按「没有这个 ID」处理，而不是拿错 ID 继续跑。
 *
 * 上游给 `rpid_str` 时**永远优先用它**：`rpid_str` 才是原文，
 * `rpid` 是已经 Number 化过的字段，长 ID 上它本身就不可信。
 */

/** @param {unknown} v @returns {string} 空串 = 不可用 */
export function asId(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return ''
    if (!Number.isSafeInteger(v)) return ''
    return String(v)
  }
  return String(v).trim()
}

/** 优先取 *_str 字段（原文），退化到数值字段。两者都不可用 → 空串。 */
export function pickId(obj, strKey = 'rpid_str', numKey = 'rpid') {
  return asId(obj?.[strKey]) || asId(obj?.[numKey])
}
