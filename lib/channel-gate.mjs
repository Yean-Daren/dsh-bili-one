/**
 * channel-gate.mjs —— 跨进程通道门卫（矩阵 :188，2026-12-11 glm）
 *
 * 三通道分型对齐 dsh-bili-eyes src/gate.js 的 gateKind 姿势：
 *   http      —— /op 路由（同源 isTrusted + OP_HTTP 白名单，已在 index.js 收口，本模块不管）
 *   mcp       —— Python 桥跨进程（vendor/bilibili-mcp/mcp_server.py 拷到数据目录的副本）
 *   internal  —— execute 直调（不经门卫）
 *
 * 两件能力：
 *  1) syncBridgeCopy —— 副本一致性校验（协议版本的落地语义：数据目录里的 mcp_server.py
 *     可能是旧副本/被别的进程改过，与 vendor 原件 hash 不一致时自动覆盖同步；
 *     这就是「call 信封版本」的真身——MCP initialize 的 protocolVersion 协商的是
 *     JSON-RPC 协议（mcp.mjs:104 已有 '2024-11-05'），业务层一致性靠副本 hash 对齐）
 *  2) gateToolCall —— MCP 通道白名单：桥启动时 tools/list 已经拉回 this.tools
 *     （lib/mcp.mjs:110-113），call() 前校验 op ∈ tools，未注册的本地短路，
 *     不浪费一次跨进程往返；tools 为空（桥没拉到清单）时放行向后兼容。
 *
 * 依赖只注入 fs/crypto，独立可测。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, copyFileSync, statSync } from 'node:fs'

/** 桥脚本业务版本：副本与 vendor 必须一致才算同版（不匹配 → 覆盖同步） */
export const BRIDGE_PROTOCOL_VERSION = 1

function fileHash(p) {
  const buf = readFileSync(p)
  return { hash: createHash('sha256').update(buf).digest('hex').slice(0, 16), size: buf.length }
}

/**
 * 比对 vendor 原件与数据目录副本，不一致自动覆盖。
 * @returns {{synced:boolean, action:'identical'|'overwritten'|'seeded'|'vendor-missing'|'copy-removed',
 *            vendorHash?:string, copyHash?:string, error?:string}}
 */
export function syncBridgeCopy({ vendorPath, copyPath }) {
  const vendorOk = existsSync(vendorPath)
  const copyOk = existsSync(copyPath)
  if (!vendorOk) {
    return { synced: false, action: 'vendor-missing', error: `vendor 原件不存在：${vendorPath}` }
  }
  const v = fileHash(vendorPath)
  if (!copyOk) {
    try {
      copyFileSync(vendorPath, copyPath)
      return { synced: true, action: 'seeded', vendorHash: v.hash }
    } catch (e) {
      return { synced: false, action: 'seed-failed', error: String(e?.message ?? e) }
    }
  }
  const c = fileHash(copyPath)
  if (c.hash === v.hash) return { synced: false, action: 'identical', vendorHash: v.hash }
  try {
    copyFileSync(vendorPath, copyPath)
    // 覆盖后再确认一次确实写进去了（防只读目录静默失败）
    const after = fileHash(copyPath)
    if (after.hash !== v.hash) {
      return { synced: false, action: 'overwrite-verify-failed', vendorHash: v.hash, copyHash: after.hash }
    }
    return { synced: true, action: 'overwritten', vendorHash: v.hash, copyHash: c.hash }
  } catch (e) {
    return { synced: false, action: 'overwrite-failed', error: String(e?.message ?? e), copyHash: c.hash }
  }
}

/**
 * MCP 通道白名单判定。桥端 tools/list 拉回来的清单就是运行时白名单。
 * @param {string[]} tools 桥注册的工具名（mcp.tools）
 * @param {string} name 本次要调的 op
 * @throws 未注册时抛中文错误（本地短路，不发起跨进程调用）
 */
export function gateToolCall(tools, name) {
  if (!Array.isArray(tools) || tools.length === 0) return // 清单没拉到 → 放行，兼容桥异常场景
  if (tools.includes(name)) return
  const sample = tools.slice(0, 8).join('、')
  throw new Error(`桥未注册此工具：${name}（桥端可用 ${tools.length} 个，如：${sample}${tools.length > 8 ? '…' : ''}）——请检查 mcp_server.py 版本是否过旧`)
}
