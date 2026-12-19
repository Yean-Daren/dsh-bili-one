// lib/prompt-template.mjs —— 六个提示词模板可全量覆盖（矩阵 :122）
// 槽位：scan 刷站子代理 / watch 定点看一条 / guard 守护提示片段 / review 深聊审查 / batchReply 批处理回复 / duty 值班一轮
// 配置层：cfg.promptOverrides（对象或 JSON 字符串），键=槽位名，值=整段模板文本（最多 20000 字）。
// 模板里可用 {{name}} 占位，由调用方传入的 vars 替换（scan: direction/n，watch: bvid）。
// 没覆盖或覆盖为空 ⇒ 原样返回内置模板，行为不变。

export const PROMPT_SLOTS = ['scan', 'watch', 'guard', 'review', 'batchReply', 'duty'];

export const PROMPT_LABELS = {
  scan: '刷站子代理（bili_scan 提示词）',
  watch: '定点看一条（bili_scan bvid 提示词）',
  guard: '守护提示片段（bili_guard.promptPart）',
  review: '深聊审查（bili_deep_talk 审查词）',
  batchReply: '批处理回复（bili_batch_reply.buildPrompt）',
  duty: '值班一轮（bili_duty 子进程提示词）',
};

export const MAX_TEMPLATE_CHARS = 20000;

export function parseTemplateOverrides(value) {
  const out = {};
  let src = value;
  if (typeof src === 'string') {
    const t = src.trim();
    if (!t) return out;
    try { src = JSON.parse(t); } catch { return out; }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
  for (const slot of PROMPT_SLOTS) {
    const v = src[slot];
    if (typeof v === 'string' && v.trim()) out[slot] = v.length > MAX_TEMPLATE_CHARS ? v.slice(0, MAX_TEMPLATE_CHARS) : v;
  }
  return out;
}

export function fillTemplate(text, vars = {}) {
  let s = String(text);
  for (const k of Object.keys(vars || {})) {
    const v = vars[k] === undefined || vars[k] === null ? '' : String(vars[k]);
    s = s.split('{{' + k + '}}').join(v);
  }
  return s;
}

export function pickTemplate(slot, defaultText, overrides, vars = {}) {
  if (!PROMPT_SLOTS.includes(slot)) return String(defaultText);
  const ov = parseTemplateOverrides(overrides);
  const tpl = ov[slot];
  if (!tpl) return String(defaultText);
  return fillTemplate(tpl, vars);
}

export function templateStatus(overrides) {
  const ov = parseTemplateOverrides(overrides);
  return {
    slots: PROMPT_SLOTS.map((slot) => ({ slot, label: PROMPT_LABELS[slot], overridden: !!ov[slot], chars: ov[slot] ? ov[slot].length : 0 })),
    overridden: Object.keys(ov),
  };
}
