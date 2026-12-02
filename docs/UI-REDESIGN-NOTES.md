# bili-one 设置面板重做 · 设计笔记（v0.3.0）

> 纪律：本面板不得手搓。四路参考全部过目后才动手（2026-12-02）。

## 参考来源（四路）
| 路 | 文件 | 行数 | 学到什么 |
|---|---|---|---|
| 1 被吸收插件 | /e/Workarea/ref-repos/dsh-bili-scroll/client.js | 1162 | data-bd-* 属性选择器系统；总开关→data-bd-sub 子项展开；badge 状态行；四 tab（日常/偏好/互动/高级）+sticky 保存栏；perDay onBlur 提交+钳制；select option/optgroup 必须钉 color-scheme（深色模式翻车案例）；**只用真实存在的 token**（用了不存在的变量→fallback 硬编码→浅色主题黑底黑字）；WatchTab 的 sessionStorage 存筛选（DSH 切视图会卸载重挂组件） |
| 2 本地同领域仓 | /e/Workarea/ref-repos/dsh-bili-subagent/client.js | 1244 | 头部=UI 规范教科书：__ModuleLoader__.load({id=package.name,factory})；进设置规范姿势 slots.inject('settings.section')——**别糊标题栏+全屏 overlay**（第一版翻车）；使用者要求的形状（总开关展开子项/数字自填/账号绑定页内/危险项默认关）；asJson 必查 res.ok+401/403 中文说明 |
| 3 本地同领域仓 | /e/Workarea/ref-repos/HaireXe-dsh-bili-whale/lib/client.js | 830 | **宿主对齐风格**（v1→v2 翻车史：两套界面一个配置=看着像两个插件）：.blw 行式（label+hint 左、控件右、border-l2 分隔线、16px 标题、max-760）；**FIELDS 唯一真相数据驱动**；**整份配置提交**（load 后改键，未显示字段不抹）；对比度翻车案例（按钮写死 #fff→深色主题白底白字→用 label-primary-foreground token） |
| 4 本地同领域仓 | /e/Workarea/ref-repos/dsh-bili-humanism | 0 client | 无 UI 面（lib/service 模式）——无参考价值，如实记录 |
| 宿主原生 | dsh-web-app lib/client.js | 未找到实物 | 以 whale 为宿主对齐代理（其头部注释明确写了对齐宿主的翻车史） |

## 设计决策（三路综合）
1. **布局骨架** = whale 的 .blw 行式（宿主对齐）：border-l2 分隔线行、label+hint 左、控件右、标题 16px、容器 max-760px。
2. **交互模式** = scroll：总开关→子项展开；badge 状态行；改动即 patch（onBlur 提交+钳制）；msg good/warn 反馈条。
3. **token 集** = whale 集（全部真实存在）：--dsw-alias-label-primary/secondary/tertiary、--dsw-alias-border-l2、--dsw-alias-brand-primary、--dsw-alias-label-primary-foreground、--dsw-alias-state-error-primary。禁止自造变量；禁止写死颜色（对比度翻车案例）。
4. **数据驱动** = whale：FIELDS 数组唯一真相，加字段只改数组。
5. **时段表格（主人点名）**：scroll 只有固定 noon/night 两行 → 升级为**可增删行编辑**（label/start/end 每行+删除按钮+「添加时段」按钮），谷时段默认 noon/night 与 lib/state.mjs WINDOWS 对齐。
6. **账号区**：凭证状态 badge + 说明（不在面板放扫码——bili-one 凭证来自 bili-one 自己的 check 流程，照 subagent「账号绑定在设置页」原则给状态与刷新入口）。
7. **危险项默认关**：自动评论/发弹幕类（如有）默认关——subagent 纪律。

## 已知翻车案例清单（必须规避）
- 标题栏按钮+全屏 overlay（subagent v1）✗
- 两套界面一个配置（whale v1）✗ → 整份配置提交
- select 弹出菜单深色模式白底白字（scroll 2026-10-23）✗ → color-scheme+option 钉色
- 按钮写死 #fff 深色主题白底白字（whale 2026-10-25）✗ → label-primary-foreground
- 用不存在的 token 变量（scroll 2026-10-21）✗ → 只用实证存在的变量
- 读不到配置只显示"读设置中…"（scroll 2026-10-19）✗ → 失败计数把话说清楚
- res.ok 不检查把 500 当成功（subagent 2026-10-16）✗ → asJson
- DSH 切视图卸载重挂丢状态（scroll 2026-11-04）✓ → sessionStorage
