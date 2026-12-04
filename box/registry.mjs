/**
 * box/registry.mjs —— B站工具箱：一个箱子，很多格子
 * ============================================================================
 * 为什么要这个东西
 *   原来 18 个工具平铺在工具表里，模型每次都得在一堆同前缀的名字里挑，
 *   挑不到就干脆不调 —— 工具越多，能用的反而越少。箱子做成一个入口：
 *
 *     bili({ op: 'search', keyword: '雨世界', limit: 5 })
 *     bili({ op: 'watch',  bvid: 'BV1xx', frames: 12 })
 *     bili({ op: 'help' })                 ← 拿全量说明书
 *
 * 开口在哪（这是设计的关键，不是工程细节）
 *   ① add(spec)     —— 任何模块把自己的能力登记成一格。加能力不改这个文件。
 *   ② attach({...}) —— 别的插件的能力包一格塞进来（scroll / humanism 用这条）。
 *   ③ groups.mjs    —— 说这格属于哪一栏、一句话是什么。不写也收，进「其它」。
 *   三处之外没有第四处。工具箱的说明文字、参数表、op 枚举全是自动生成的，
 *   所以「加了一个能力但说明书忘了改」这件事在结构上不可能发生。
 * ============================================================================
 */
import { GROUPS, FALLBACK_GROUP, groupOf, briefOf, needsOf } from './groups.mjs'

/** 门面工具名。改这里就够了，全项目只有这一个名字。 */
export const BOX_NAME = 'bili'

export function createBox({ log = () => {}, safe = (v) => v, mapError = null } = {}) {
  /** op → { op, name, description, parameters, execute, source } */
  const OPS = new Map()

  const strip = (n) => String(n ?? '').trim().replace(/^bili[_-]/, '')

  /**
   * 登记一格能力。
   * @param spec 就是原 tool({ name, description, parameters, execute }) 那一坨
   * @param source 来源标记，出问题时能一眼看出是哪家给的能力
   */
  function add(spec, source = 'self') {
    const op = strip(spec?.name)
    if (!op) {
      log(`box: 跳过没名字的能力（${source}）`)
      return null
    }
    if (typeof spec.execute !== 'function') {
      log(`box: 跳过 ${op} —— 没有 execute（${source}）`)
      return null
    }
    if (OPS.has(op)) log(`box: op 重名，后来的覆盖前面：${op}（${source}）`)
    OPS.set(op, {
      op,
      name: spec.name,
      description: spec.description ?? '',
      parameters: spec.parameters ?? {},
      execute: spec.execute,
      source,
    })
    return op
  }

  /**
   * 把外部插件的一格能力收进来。
   * 用法（第二批接 scroll / humanism 时）：
   *   box.attach({
   *     op: 'cover',  source: 'dsh-bili-scroll',
   *     brief: '看封面', needs: 'bvid',
   *     parameters: { bvid: { type: 'string', description: 'BV号' } },
   *     async execute(a, e) { return scroll.cover(a.bvid, e?.signal) },
   *   })
   */
  function attach({ op, source = 'external', brief, needs, description, parameters, execute }) {
    const key = strip(op)
    if (!key) return null
    if (typeof execute !== 'function') {
      log(`box: attach 跳过 ${key} —— 没有 execute`)
      return null
    }
    return add(
      {
        name: `${BOX_NAME}_${key}`,
        description: description ?? brief ?? key,
        parameters: parameters ?? {},
        execute,
      },
      source,
    )
  }

  /** 有没有这一格 */
  function has(op) {
    return OPS.has(strip(op))
  }

  function get(op) {
    return OPS.get(strip(op))
  }

  // ── 参数表：把各格子的参数摊平 ──────────────────────────────────────────
  // 同名参数只留一份，描述里标上「谁要用它」，避免模型以为某个参数对所有 op 都必填。
  // ⚠️ 输出必须是宿主 schema DSL 认得的键 —— 2026-11-17 真撞过：
  //    多带了 owners（Set）就直接 JsonSchemaError: unsupported JSON schema 整只箱子挂不出去。
  const SCHEMA_KEYS = ['type', 'description', 'enum', 'items', 'properties', 'additionalProperties', 'minimum', 'maximum', 'default']

  function collectParams() {
    const cells = new Map()
    for (const spec of OPS.values()) {
      for (const [key, def] of Object.entries(spec.parameters ?? {})) {
        if (!def || typeof def !== 'object') continue
        if (!cells.has(key)) {
          cells.set(key, { def, desc: `[${spec.op}] ${def.description ?? ''}`.trim(), owners: new Set([spec.op]) })
        } else {
          const cur = cells.get(key)
          if (!cur.owners.has(spec.op)) {
            cur.owners.add(spec.op)
            const line = `[${spec.op}] ${def.description ?? ''}`.trim()
            if (line && !cur.desc.includes(line)) cur.desc += `；${line}`
          }
        }
      }
    }

    const out = {}
    for (const [key, cell] of cells) {
      const clean = {}
      for (const k of SCHEMA_KEYS) {
        if (cell.def[k] !== undefined) clean[k] = cell.def[k]
      }
      if (!clean.type) clean.type = 'string'
      // 宿主规定：object 类型必须显式写 additionalProperties，不然整只箱子挂不出去
      if (clean.type === 'object' && clean.additionalProperties === undefined) clean.additionalProperties = true
      clean.description = cell.desc
      out[key] = clean
    }
    return out
  }

  // ── 说明书：按抽屉排，一行一格 ──────────────────────────────────────────
  function buildDescription() {
    const byGroup = new Map()
    for (const op of OPS.keys()) {
      const g = groupOf(op)
      if (!byGroup.has(g)) byGroup.set(g, [])
      byGroup.get(g).push(op)
    }

    const lines = []
    lines.push('B站工具箱：一个入口，用 op 选动作。选不到就先 bili({op:"help"}) 拿全量说明书。')

    const order = [...GROUPS.map((g) => g.key)]
    for (const g of order) {
      const ops = byGroup.get(g)
      if (!ops?.length) continue
      const meta = GROUPS.find((x) => x.key === g) ?? FALLBACK_GROUP
      const cells = ops.map((op) => {
        const b = briefOf(op)
        return b ? `${op}=${b}` : op
      })
      lines.push(`【${meta.title}】${cells.join(' | ')}`)
    }
    if (byGroup.has(FALLBACK_GROUP.key)) {
      const ops = byGroup.get(FALLBACK_GROUP.key)
      lines.push(`【${FALLBACK_GROUP.title}】${ops.join(' | ')}（未归类，见 box/groups.mjs）`)
    }

    lines.push('参数：只有当前 op 对应的那几个要用，别的留空。help 里能查到每一格要什么。')
    return lines.join('\n')
  }

  /** 全量说明书（op=help 的返回值） */
  function manual() {
    const doc = {
      tool: BOX_NAME,
      '用法': `bili({ op: '<动作>', ...参数 })`,
      'op 数量': OPS.size,
      '抽屉': {},
    }
    for (const g of [...GROUPS, FALLBACK_GROUP]) {
      const ops = [...OPS.keys()].filter((op) => groupOf(op) === g.key)
      if (!ops.length) continue
      doc['抽屉'][g.title] = ops.map((op) => {
        const spec = OPS.get(op)
        return {
          op,
          '说明': briefOf(op) || spec.description?.split('\n')[0] || '',
          '要的参数': needsOf(op) || Object.keys(spec.parameters ?? {}).join(' / ') || '（无）',
          '来源': spec.source,
        }
      })
    }
    return doc
  }

  // ── 门面：真正交给宿主注册的那个工具 ────────────────────────────────────
  function toolSpec() {
    const params = collectParams()

    return {
      name: BOX_NAME,
      description: buildDescription(),
      // 宿主 defineTool 的 parameters 是「平铺 property map」（key→value schema，
      // required 用条目上的 required:true 注解），不是 JSON-Schema 包装——
      // 此前包了 {type:'object', properties:...} 外壳，type:'object' 字符串
      // 被当成名叫 type 的参数条目校验而炸（plugin.log「工具箱挂出失败」四连）。
      parameters: {
        op: {
          type: 'string',
          description: `要做的动作，可选：${[...OPS.keys()].join(' / ')}；help=看完整说明书`,
          required: true,
        },
        ...params,
      },
      async execute(args, exec) {
        const op = strip(args?.op)
        if (!op) {
          return {
            ok: false,
            why: 'op 是空的：告诉我要做什么',
            可选: [...OPS.keys()],
          }
        }
        if (op === 'help') return manual()

        const spec = OPS.get(op)
        if (!spec) {
          return {
            ok: false,
            why: `没有这个动作：${op}`,
            可选: [...OPS.keys()],
            提示: `bili({op:'help'}) 看每一格要什么参数`,
          }
        }

        // 只把参数原样递进去，不做改写 —— 各格子的 execute 自己知道要什么
        const { op: _drop, ...payload } = args ?? {}
        try {
          return safe(await spec.execute(payload, exec))
        } catch (e) {
          // mapError 让宿主侧保留自己的语义（比如限速拦截要带 blocked 标记）
          const mapped = typeof mapError === 'function' ? mapError(e, op) : null
          if (mapped) return mapped
          return { ok: false, op, why: e?.message ?? String(e) }
        }
      },
    }
  }

  return {
    add,
    attach,
    has,
    get,
    manual,
    toolSpec,
    list: () => [...OPS.keys()],
    get size() {
      return OPS.size
    },
  }
}
