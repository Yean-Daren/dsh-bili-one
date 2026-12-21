// lib/duty-tools.mjs —— 值班轮 MCP 工具白名单（矩阵 :96 / :214）
// 吸收自 /e/Workarea/projects/dsh-bili-scroll/index.js:1366 mcpWhitelist（值班 overlay 的 envTools）。
// 主轮的白名单是「vendor 全集 − 写工具」（lib/mcp.mjs allowlistFor）；
// 值班轮再收一层窄口：只给只读件 + （按守卫开的）转写 / 回复，写工具一律不下发。

/** 值班模型永远能拿到的只读工具（与 dsh-bili-scroll 的值班白名单一致，另加本仓有的只读件） */
export const DUTY_READ_TOOLS = [
  'bili_search',
  'bili_comments',
  'bili_subtitle',
  'bili_video_info',
  'bili_danmaku',
  'bili_recommend',
  'bili_user_info',
  'bili_user_videos',
  'bili_hot_videos',
  'bili_hot_buzzwords',
  'bili_weekly_hot',
  'bili_rank',
  'bili_video_zones',
  'bili_favorite_lists',
  'bili_favorite_content',
  'bili_crawl',
]

/** 转写三件：只有装了 ASR 才给（cfg.asrInstalled === false 视为没装） */
export const DUTY_TRANSCRIBE_TOOLS = ['bili_transcribe', 'bili_transcribe_start', 'bili_transcribe_result']

/**
 * 这一轮值班的 MCP 白名单数组。
 *   cfg.autoComment === true 且 cfg.dmMode !== 'only' → 才给 bili_reply（写动作，仍走写闸）
 *   cfg.asrInstalled !== false → 给转写三件
 * 返回去重数组（顺序固定：只读 → 转写 → 回复）。
 */
export function dutyMcpTools(cfg = {}) {
  const out = new Set(DUTY_READ_TOOLS)
  if (cfg && cfg.asrInstalled !== false) for (const t of DUTY_TRANSCRIBE_TOOLS) out.add(t)
  if (cfg && cfg.autoComment === true && cfg.dmMode !== 'only') out.add('bili_reply')
  return [...out]
}

/** 逗号串形式（写进 overlay 的 BILI_MCP_TOOLS） */
export function dutyMcpToolsCsv(cfg = {}) {
  return dutyMcpTools(cfg).join(',')
}
