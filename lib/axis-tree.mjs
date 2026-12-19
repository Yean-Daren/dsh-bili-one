/**
 * lib/axis-tree.mjs —— 兴趣轴树：内置轴 + 用户增量（axis-tree.json）+ 手动编辑
 * ============================================================================
 * 矩阵 :249 兴趣轴树（一级 → 子簇 → 检索词）/ :250 用户轴树合并（只存增量）/ :272 手动编辑 /tree
 *
 * 吸收自 dsh-bili-jar lib/tree.mjs + lib/axis-presets.mjs：
 *   · 内置 = 30 个分区预设（AXIS_PRESETS）+ 手写轴（AXIS_TREE），同名以手写为准
 *   · 用户树只存「新增/覆盖」的部分，启动时和内置合并（mergeNode）
 *   · mergeNode：search 追加去重、groups 第一组追加去重、subs 按名字追加（同名 terms 合并去重）、cats/none 追加去重
 *   · 没在树里定义的轴 → FALLBACK（轴词 + 同义词当一组）
 * ============================================================================
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { AXIS_PRESETS } from './axis-presets.mjs'

/** 手写的那几根（同名覆盖预设） */
export const AXIS_TREE = {
  deepseek: {
    search: ['deepseek', 'dsh', '深度求索'],
    groups: [['deepseek', 'dsh', '深度求索']],
    subs: [],
    cats: ['科技数码', '知识'],
    none: [],
  },
  时政: {
    search: ['时政', '国际局势'],
    groups: [['时政', '国际', '局势', '时事', '外交', '地缘', '大选', '关税', '制裁', '冲突', '战争', '军事']],
    subs: [
      { name: '中东', terms: ['以色列', '哈马斯', '伊朗', '中东', '加沙'] },
      { name: '美国', terms: ['特朗普', '川普', '拜登', '白宫', '美国大选'] },
      { name: '俄乌', terms: ['俄乌', '普京', '泽连斯基', '乌克兰', '俄罗斯'] },
      { name: '台海', terms: ['台海', '两岸', '台湾'] },
      { name: '欧洲', terms: ['欧盟', '北约', '欧洲', '德国', '法国', '英国'] },
    ],
    cats: ['资讯', '知识'],
    none: [],
  },
  科技测评: {
    search: ['科技测评', '数码'],
    groups: [
      ['科技', '数码', '手机', '电脑', 'ai', '相机', '耳机', '显卡', '外设', '软件', '硬件', '芯片', '平板', '笔记本'],
      ['测评', '评测', '实测', '上手', '开箱', '横评', '对比'],
    ],
    subs: [
      { name: '电脑硬件', terms: ['显卡', 'cpu', '装机', '硬件', '主板', '散热', '内存'] },
      { name: '耳机', terms: ['耳机', '降噪', 'hifi', '音频'] },
      { name: '手机', terms: ['手机', '红米', '小米', 'iphone', '华为', '荣耀'] },
      { name: '笔记本', terms: ['笔记本', '轻薄本', '游戏本'] },
    ],
    cats: ['科技数码'],
    none: ['英雄联盟', 'lpl', '赛事', '电竞', '比赛集锦'],
  },
  健身教程: {
    search: ['健身教程', '健身跟练'],
    groups: [
      ['健身', '训练', '减脂', '增肌', '瑜伽', '拉伸', '有氧', '力量', '塑形'],
      ['教程', '跟练', '计划', '动作', '入门', '新手'],
    ],
    subs: [
      { name: '增肌', terms: ['增肌', '肌肉', '力量', '哑铃', '卧推', '手臂'] },
      { name: '减脂', terms: ['减脂', '减肥', '燃脂', '有氧', '体脂'] },
      { name: '跟练', terms: ['跟练', '健身操', '瑜伽', '拉伸', '普拉提'] },
    ],
    cats: ['健身', '运动', '体育'],
    none: ['机器人', '编程', '开发', '算法', '强化学习', '代码', '运控'],
  },
}

/** 出厂树 = 分区预设 + 手写（同名以手写为准） */
export const AXIS_BASE = { ...AXIS_PRESETS, ...AXIS_TREE }

/** 没在树里定义的轴：轴词 + 同义词当一组 */
export const SYNONYMS = {
  deepseek: ['deepseek', 'dsh', '深度求索', 'deepseek harness'],
  时政: ['时政', '国际', '局势', '时事', '观察', '解读', '新闻'],
  科技测评: ['测评', '评测', '实测', '上手', '横评', '开箱', '体验'],
  健身教程: ['健身', '训练', '动作', '增肌', '减脂', '拉伸', '教程'],
}

const uniq = (arr) => Array.from(new Set((arr || []).map((x) => String(x || '').trim()).filter(Boolean)))

export const FALLBACK = (key) => {
  const k = String(key || '').trim()
  const words = uniq([k, ...(SYNONYMS[k] || [])])
  return { search: words, groups: [words], subs: [], cats: [], none: [] }
}

/** 合并：内置打底，用户的往后追加（同名子簇 terms 合并去重） */
export function mergeNode(base, add) {
  if (!add || typeof add !== 'object') return base
  const subs = [...(base.subs || []).map((s) => ({ name: s.name, terms: uniq(s.terms) }))]
  for (const s of Array.isArray(add.subs) ? add.subs : []) {
    const name = String(s?.name || '').trim()
    if (!name) continue
    const i = subs.findIndex((x) => x.name === name)
    if (i >= 0) subs[i] = { name, terms: uniq([...(subs[i].terms || []), ...(s.terms || [])]) }
    else subs.push({ name, terms: uniq(s.terms || []) })
  }
  const baseGroups = base.groups || []
  const addGroups = add.groups || []
  const groups = baseGroups.length
    ? baseGroups.map((g, i) => (i === 0 ? uniq([...g, ...(addGroups[0] || [])]) : [...g]))
    : addGroups.map((g) => [...g])
  return {
    ...base,
    search: uniq([...(base.search || []), ...(add.search || [])]),
    groups,
    subs,
    cats: uniq([...(base.cats || []), ...(add.cats || [])]),
    none: uniq([...(base.none || []), ...(add.none || [])]),
  }
}

/** 这根轴最终用的节点（内置 + 用户树） */
export function nodeFor(axis, userTree = {}) {
  const key = String(axis || '').trim()
  const base = AXIS_BASE[key] || FALLBACK(key)
  const add = userTree && typeof userTree === 'object' ? userTree[key] : null
  return add ? mergeNode(base, add) : base
}

const MAX_AXIS = 40
const MAX_SUB_NAME = 24
const MAX_TERMS = 8
const MAX_SEARCH = 20

function readTreeFile(file) {
  if (!file) return {}
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
  } catch { return {} }
}

/**
 * @param {{file?: string}} opts
 * @returns {{file:string, getUser:()=>object, nodeFor:(axis:string)=>object, list:(extra?:string[])=>{axes:string[],presets:string[],user:string[]}, edit:(axis:string,action:string,payload?:object)=>{ok:boolean,error?:string,node?:object}, reset:(axis:string)=>{ok:boolean}, save:()=>boolean}}
 */
export function makeAxisTreeStore({ file } = {}) {
  let userTree = readTreeFile(file)

  const save = () => {
    if (!file) return false
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(userTree, null, 2), 'utf8')
      return true
    } catch { return false }
  }

  const getUser = () => userTree
  const nodeOf = (axis) => nodeFor(axis, userTree)
  const list = (extra = []) => ({
    axes: uniq([...Object.keys(AXIS_BASE), ...Object.keys(userTree), ...(Array.isArray(extra) ? extra : [])]),
    presets: Object.keys(AXIS_BASE),
    user: Object.keys(userTree),
  })

  function edit(axis, action, payload = {}) {
    const key = String(axis || '').trim().slice(0, MAX_AXIS)
    if (!key) return { ok: false, error: '缺 axis' }
    const act = String(action || 'addSub')
    const cur = userTree[key] || {}
    const node = {
      ...cur,
      subs: Array.isArray(cur.subs) ? cur.subs.map((s) => ({ name: s.name, terms: uniq(s.terms) })) : [],
      search: uniq(cur.search || []),
    }

    if (act === 'addSub') {
      const name = String(payload?.name || '').trim().slice(0, MAX_SUB_NAME)
      const terms = uniq((Array.isArray(payload?.terms) ? payload.terms : []).map((x) => String(x).trim())).slice(0, MAX_TERMS)
      if (!name || !terms.length) return { ok: false, error: '子簇要名字和词' }
      const i = node.subs.findIndex((x) => x.name === name)
      if (i >= 0) node.subs[i] = { name, terms: uniq([...(node.subs[i].terms || []), ...terms]) }
      else node.subs.push({ name, terms })
    } else if (act === 'delSub') {
      const name = String(payload?.name || '').trim()
      if (!name) return { ok: false, error: '缺 name' }
      node.subs = node.subs.filter((x) => x.name !== name)
    } else if (act === 'addSearch') {
      const word = String(payload?.word || '').trim()
      if (!word) return { ok: false, error: '缺 word' }
      node.search = uniq([...node.search, word]).slice(0, MAX_SEARCH)
    } else if (act === 'delSearch') {
      const word = String(payload?.word || '').trim()
      if (!word) return { ok: false, error: '缺 word' }
      node.search = node.search.filter((w) => w !== word)
    } else if (act === 'reset') {
      const next = { ...userTree }
      delete next[key]
      userTree = next
      save()
      return { ok: true, node: nodeOf(key) }
    } else {
      return { ok: false, error: `不认识的动作：${act}` }
    }

    userTree = { ...userTree, [key]: node }
    save()
    return { ok: true, node: nodeOf(key) }
  }

  function reset(axis) {
    const key = String(axis || '').trim()
    if (!key) return { ok: false }
    const next = { ...userTree }
    delete next[key]
    userTree = next
    save()
    return { ok: true }
  }

  return { file: file || '', getUser, nodeFor: nodeOf, list, edit, reset, save }
}
