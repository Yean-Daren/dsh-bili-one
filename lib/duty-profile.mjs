// lib/duty-profile.mjs —— 值班 profile 装配 / overlay（矩阵 :94）
// 吸收自 dsh-bili-scroll index.js:1392/1414/1483：
//   · 值班跑在「最小权限 profile」bili-duty 上：只有 dsh-base + dsh-headless 两个 bundle；
//     文件系统 / 命令执行 / 联网 / 子代理 / 工作流 / 插件管理 一律禁掉。
//   · 装配：把模板整份铺到 <dshHome>/profiles/bili-duty（每次覆盖，坏了就重铺）。
//   · overlay：<dir>/duty-overlay.yml，经 --patch 传给 dsh：补开账号/授权插件、指定模型、挂 MCP。
//   · 选 profile：用户显式选了别的照用；默认 headless / bili-duty 走值班 profile（装配成功才用）。
// 纯函数为主：文件写入只有 ensureDutyProfile / writeOverlay 两个落点。

import * as nodeFs from 'node:fs'

export const DUTY_PROFILE_NAME = 'bili-duty'
export const DUTY_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless']

/** 值班 profile 里禁掉的插件 id（抄自参考模板，写错 id DSH 只会当无事发生，不会起不来） */
export const DUTY_DISABLED_IDS = [
  'tool-bash', 'tool-pwsh', 'tool-jobs', 'jobs', 'tool-ralph',
  'tool-fs', 'tool-fs-search',
  'tool-web', 'web-fetch-http', 'web-search-deepseek',
  'tool-subagent', 'tool-subagent-fork', 'tool-subagent-control', 'tool-subagent-list-agents',
  'subagent', 'subagent-fork-in-process', 'subagent-spawn-in-process',
  'workflow-ptc', 'ptc-runtime', 'tool-workflow',
  'skill', 'skill-filesystem', 'skill-badge', 'tool-skill', 'agent-instructions',
  'tool-plugin-manager', 'plugin-manager', 'hmr',
  'goal', 'command-goal', 'tool-goal', 'goal-round-driver',
  'plan-mode', 'tool-todo', 'mcp-resources',
]

/** YAML 单引号转义：撇号写两遍 */
export function quoteYaml(v) {
  return "'" + String(v).replace(/'/g, "''") + "'"
}

/** 模板文件内容（三份：package.json / cordis.yml / cordis.patch.yml） */
export function profileTemplate() {
  const pkg = {
    name: 'dsh-profile-' + DUTY_PROFILE_NAME,
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: DUTY_BUNDLES.slice() } },
  }
  const patch = [
    '# 值班轮专用 profile：只留 dsh-base + dsh-headless；工具面一律关，B站 数据走 MCP。',
    '- id: credentials', '  disabled: false',
    '- id: authorization', '  disabled: false',
    '- id: deepseek-account', '  disabled: false',
    '- id: agent-default-model', '  config:', '    provider: deepseek-account', '    model: deepseek-flash',
    ...DUTY_DISABLED_IDS.flatMap((id) => ['- id: ' + id, '  disabled: true']),
    '',
  ].join('\n')
  return {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'cordis.yml': '[]\n',
    'cordis.patch.yml': patch,
  }
}

/** 铺一份最小权限 profile（整份覆盖）。返回 {ok, dir, error?} */
export function ensureDutyProfile({ profilesDir, name = DUTY_PROFILE_NAME, fs = nodeFs } = {}) {
  const dir = joinPath(profilesDir, name)
  try {
    const files = profileTemplate()
    for (const [fn, text] of Object.entries(files)) {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(joinPath(dir, fn), text, 'utf8')
    }
    return { ok: true, dir }
  } catch (e) {
    return { ok: false, dir, error: String(e?.message ?? e) }
  }
}

function joinPath(a, b) {
  const left = String(a ?? '').replace(/[\\/]+$/, '')
  return left ? left + '/' + b : String(b)
}

/**
 * 这一轮真正用哪个 profile：
 *   want 填了别的（不是 headless / bili-duty）→ 照用；
 *   否则 state 为 ok → bili-duty；没铺上 → want || headless（退回，权限更大）。
 */
export function effectiveProfile({ want = '', state = 'missing', name = DUTY_PROFILE_NAME } = {}) {
  const w = String(want ?? '').trim()
  if (w && w !== 'headless' && w !== name) return w
  return state === 'ok' ? name : (w || 'headless')
}

/**
 * overlay YAML：补开账号三件套 + 指定模型 + （可选）MCP 挂载。
 *   opts.model = {provider, model, reasoningEffort?} ；opts.mcp = {pythonPath, script, envTools[]}
 */
export function buildOverlay({ model = null, mcp = null } = {}) {
  const yml = []
  for (const id of ['credentials', 'authorization', 'deepseek-account']) {
    yml.push('- id: ' + id, '  disabled: false', '')
  }
  if (model && model.provider && model.model) {
    yml.push(
      '- id: agent-default-model',
      '  config:',
      '    provider: ' + quoteYaml(model.provider),
      '    model: ' + quoteYaml(model.model),
      ...(model.reasoningEffort ? ['    reasoningEffort: ' + quoteYaml(model.reasoningEffort)] : []),
      '',
    )
  }
  if (mcp && mcp.pythonPath && mcp.script) {
    const posix = (p) => String(p).replace(/\\/g, '/')
    yml.push(
      '- insert:',
      '    - id: mcp-bili-duty',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: bili-duty',
      '        transport: stdio',
      '        command: ' + quoteYaml(posix(mcp.pythonPath)),
      '        args:',
      '          - ' + quoteYaml(posix(mcp.script)),
      ...(Array.isArray(mcp.envTools) && mcp.envTools.length
        ? ['        env:', '          BILI_MCP_TOOLS: ' + quoteYaml(mcp.envTools.join(','))]
        : []),
      '',
    )
  }
  return yml.join('\n')
}

/** 写 overlay 文件；返回 {ok, file, error?} */
export function writeOverlay({ file, model, mcp, fs = nodeFs } = {}) {
  try {
    const text = buildOverlay({ model, mcp })
    fs.writeFileSync(file, text, 'utf8')
    return { ok: true, file }
  } catch (e) {
    return { ok: false, file, error: String(e?.message ?? e) }
  }
}

/** 从 'name@1.2.3' / '@scope/name@1.2.3' / 'link:...' 里取包名 */
export function specName(spec) {
  const s = String(spec ?? '').trim()
  if (!s) return ''
  const at = s.lastIndexOf('@')
  if (at > 0) return s.slice(0, at)
  return s
}

/**
 * 给 profile 装线路插件：读 package.json → dependencies 里加/改一条 → 写回。
 * 返回 {ok, added, changed, name, version, error?}；已有同版本 ⇒ added:false, changed:false。
 */
export function addPluginToProfile({ profileDir, spec, version = 'latest', fs = nodeFs } = {}) {
  const name = specName(spec)
  if (!name) return { ok: false, added: false, changed: false, error: '缺少插件名' }
  const file = joinPath(profileDir, 'package.json')
  let pkg = null
  try { pkg = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
    return { ok: false, added: false, changed: false, name, error: '读 profile/package.json 失败：' + String(e?.message ?? e) }
  }
  if (!pkg || typeof pkg !== 'object') return { ok: false, added: false, changed: false, name, error: 'package.json 不是对象' }
  if (!pkg.dependencies || typeof pkg.dependencies !== 'object') pkg.dependencies = {}
  const added = !(name in pkg.dependencies)
  const changed = added || pkg.dependencies[name] !== version
  if (changed) pkg.dependencies[name] = version
  if (changed) {
    try { fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n', 'utf8') } catch (e) {
      return { ok: false, added, changed: false, name, error: '写 profile/package.json 失败：' + String(e?.message ?? e) }
    }
  }
  return { ok: true, added, changed, name, version }
}

/** 装插件的 dsh 命令行参数（参考 index.js:963-1011）：dsh plugin --profile <p> add <spec> */
export function installPluginArgs({ profile, spec } = {}) {
  const args = ['plugin', '--profile', String(profile || '')]
  if (spec) args.push('add', String(spec))
  return args
}
