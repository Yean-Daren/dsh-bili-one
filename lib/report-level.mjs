// lib/report-level.mjs —— 报告强度三档（矩阵 §4.3「报告强度三档 reportLevel」）
//
// 吸收自 dsh-bili-scroll index.js:930/1260-1266：full 完整版 / brief 薄版 / off 不写报告。
// bili-one 的刷站报告由子代理按提示词交回、宿主写文件（afterScan）；
// 所以这里一份「给提示词的话」+ 一份「宿主写作闸」两处都要用同一档。

export const REPORT_LEVELS = ['full', 'brief', 'off']

/** 任何不认识的输入都回落 full（跟 config.mjs 的校验同义，防手改 json） */
export function normReportLevel(v) {
  const s = String(v ?? '').trim()
  return REPORT_LEVELS.includes(s) ? s : 'full'
}

/** 给子代理提示词的「报告怎么写」一句 */
export function scanReportNote(level) {
  switch (normReportLevel(level)) {
    case 'brief':
      return '日报写成薄版：每条一两行（值不值得 + 链接）就够，别写长摘要。'
    case 'off':
      return '这一轮不要写日报文件，也别生成任何报告；只有真发了评论就一句话记下。'
    default:
      return '报告写完整版：每条说清标题、BV号、讲了什么、为什么值得、评论区反响。'
  }
}

/** 宿主侧：这一档要不要往 out/日期.md 落文件 */
export function shouldWriteReport(level) {
  return normReportLevel(level) !== 'off'
}
