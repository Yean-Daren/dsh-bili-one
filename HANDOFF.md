
## v0.3.0 交接（2026-12-03 00:44，明日新会话接手）

### 已完成（已 push，origin=970de68）
- v0.3.0 UI 全量重写：client.js（~570 行，四路参考：scroll 1162 行 CSS 系统/subagent 1244 行 settings.section 规范/whale FIELDS 唯一真相/humanism 无 UI）+ lib/state.mjs 谷时段表格支持（valleyWindows cfg.windows 数组，off:true 剔除，全空兜底默认两窗）。
- 验证：node --check 双 OK + box/selftest.mjs 全过（45 格/31 参数）+ 谷时段单测三态全过。
- 实验场挂载：E:/Workarea/projects/dsh-bili-one（copy 自 D 盘）+ junction + cu-lab profile bundles 含 @yean/dsh-bili-one，3100 启动无 resolve 报错。
- computer-one 已从 profile 卸载（/tmp/trim-profile.mjs，bundles=4）——设置侧栏 Computer One 分区已消失（截图 E:/Workarea/pulls/bili-v030-settings-modal.png 实锤）。

### 未决问题（明日第一件事：先查代码再测试）
**刷B站设置分区未出现在设置侧栏**（Our Free Model 的 section 正常出现=宿主机制正常）。待查三点：
1. 插件页「刷B站」启用状态——上次坐标点击启用（checked=true）是上一个实例（pid 22144/25228 时代），3100 重启后 installed 状态是否持久化未知。
2. client.js 加载报错——EGO 打开 3100 后看 console（ego_cdp Runtime.consoleAPICalled 或插件页详情错误显示）。
3. v0.3.0 client.js 注入代码 bug——重点审查 apply() 里 slots.inject('settings.section', ...) 段（order:7）与 subagent 参考实现的差异（slots.register 的 name/id/order/scope 参数、Panel 组件渲染、CSS 数组拼接）。

### 3100 环境事实
- 宿主跑在后台 job bash-c1e48759abb44904（pid 3908，token=03Aw3aQD1RMykZJY4L_YD_V93opmA5IlGQyyNTCRV4I）。
- token 获取可靠通道：kill 宿主 → run_in_background 跑 PowerShell 前台 node（job bash 管道捕获 stdout）→ job_output 读 token 行。**不要用 *>> boot.log（块缓冲不 flush）也不要 nohup >>（同样）**。
- EGO 教训：React 受控 switch 用坐标点击（ref 点击无效）；设置弹窗 ESC 关闭；插件页「更多」菜单只有浏览/创建两项。

### 明日流程（按 WORKFLOW-RULES §4）
静态检查（注入段代码审查+插件页状态）→ 修复 → 自检过 → 重启 3100 → 实机截图 → 测试日志 outputs/TEST-LOG-bili-v030.md → §5 清 .bak（client.js.bak-qwen-ui1 等三个）→ §1-3 继续下一箱。

### 工作纪律提醒（主人立宪五条）
docs/WORKFLOW-RULES.md（info-one 仓）——§2 完成范畴（含前端 UI 三面）、§3 吸收协议（后端+前端）、§4 E 盘副本→实验场测试→归档 push、§5 垃圾清理。
