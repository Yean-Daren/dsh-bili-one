#!/usr/bin/env node
/**
 * scripts/bili-cli.mjs —— bili-one 本地命令行（矩阵 :168 / :321）
 * 用法: node scripts/bili-cli.mjs <子命令> [参数...] [--base=URL] [--json]
 *       node scripts/bili-cli.mjs help
 * 写子命令强制 --dry | --go 二选一；走本地 HTTP 面板接口（默认 http://127.0.0.1:3081/api/bili-one）。
 */
import { runCli } from '../lib/cli.mjs'

const code = await runCli(process.argv.slice(2))
process.exitCode = code
