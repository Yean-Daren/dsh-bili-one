/**
 * lib/deps-shape.mjs —— 依赖体检的结构化条目（矩阵 :323）
 * 每条固定四字段：{ name, ok, detail, fix }
 *   name   项目名（中文/英文均可）
 *   ok     是否通过（布尔）
 *   detail 体检细节（实际版本/路径/失败原因，必为字符串）
 *   fix    不通过时的修复指引（必为字符串）
 */
export const DEP_FIX = {
  python: 'bili_setup 一键装依赖',
  'yt-dlp': '装 yt-dlp 作 fallback 视频源，或用 bili_setup',
  ffmpeg: '装 ffmpeg（winget install ffmpeg）或设 FFMPEG 环境变量',
  ffprobe: 'ffprobe 随 ffmpeg 一起装',
  数据目录: '检查数据目录是否可写（权限/磁盘）',
}

export function shapeDep(name, ok, detail, fix) {
  return {
    name: String(name ?? ''),
    ok: !!ok,
    detail: String(detail ?? (ok ? 'ok' : '未通过')),
    fix: String(fix ?? DEP_FIX[name] ?? '检查环境后重试'),
  }
}

export function shapeDeps(items) {
  return (Array.isArray(items) ? items : []).map((x) => shapeDep(x?.name, x?.ok, x?.detail, x?.fix))
}

/** 汇总 status/text：所有 ok 为 ok，否则 degraded */
export function summarizeDeps(items) {
  const list = shapeDeps(items)
  const bad = list.filter((x) => !x.ok).map((x) => x.name)
  return {
    status: bad.length === 0 ? 'ok' : 'degraded',
    text: bad.length === 0 ? '依赖齐全' : `缺：${bad.join('、')}`,
    items: list,
  }
}
