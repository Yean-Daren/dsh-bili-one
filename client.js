/**
 * dsh-bili-one —— 浏览器半端（「设置」里的一页 + 会话视图「刷过的视频」）
 * ============================================================================
 * v0.3.0 重做（2026-12-02）：本文件不是手搓的。四路参考全部过目后才动笔，
 * 过程与翻车案例清单见 docs/UI-REDESIGN-NOTES.md：
 *   · dsh-bili-scroll/client.js（1162 行）—— data-bd-* 交互模式 / badge 状态行 /
 *     总开关→子项展开 / select 深色模式钉色 / 只用真实存在的 token
 *   · dsh-bili-subagent/client.js（1244 行）—— __ModuleLoader 自注册约定 /
 *     slots.inject('settings.section') 规范姿势（别糊标题栏+全屏 overlay）/
 *     asJson 必查 res.ok / 危险项默认关
 *   · HaireXe-dsh-bili-whale/lib/client.js（830 行）—— 宿主对齐的 .blw 行式布局 /
 *     FIELDS 唯一真相 / 整份配置提交（未显示字段不抹）/ label-primary-foreground
 *   · dsh-bili-humanism —— 无 UI 面，无参考价值（如实记录）
 *
 * R-06 F1：组件库逐字取自 dsh-bili-pond client.js:449-541（bd→bo），
 * CSS 八段+变量层取自 pond :64-77/:104-146/:149-190/:221-234/:322-343/:352-367/:2194-2198；
 * 外壳 BiliOnePanel（顶栏+5 tab 空态+设置 tab 嵌 BiliOneSection），tab 写法照 openbiliclaw LIBRARY_TABS。
 * 数据流不变：GET/POST /api/bili-one/config（整份 cfg 提交）+ GET /status +
 * 登录轮询 + POST /cookie + POST /run + GET /history。
 * ============================================================================
 */
window.__ModuleLoader__.load({
  // id 必须与 package.json name 一致（宿主 manifest.plugins[].id = name），否则 ClientModuleSystem.arrive 判「loaded without registering」永不渲染（2026-12-04 浏览器实测抓出的先天缺陷）
  id: "@yean/dsh-bili-one",
  factory: (require) => {
    const React = require("react");
    const { createElement: h, useCallback, useEffect, useRef, useState } = React;

    const API = "/api/bili-one";
    const CSS_TAG = "dsh-bili-one/section.css";

    /* ── 样式：whale 的宿主对齐行式 + scroll 的交互件。只用实证存在的 token ── */
    const CSS = [
      ".bo{max-width:760px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:6px}",
      ".bo-title{margin:0;font-size:16px;font-weight:500;line-height:24px}",
      ".bo-intro{color:var(--dsw-alias-label-tertiary);margin:0 0 4px;font-size:13px;line-height:20px}",
      ".bo-group{margin-top:14px;font-size:13px;font-weight:600;line-height:20px}",
      ".bo-sub{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);padding:10px 12px;display:flex;flex-direction:column;gap:8px}",
      ".bo-wtag{font-size:11px;line-height:18px;padding:1px 8px;border-radius:6px;white-space:nowrap}",
      ".bo-wtag-on{color:#3fb950;background:color-mix(in srgb,#3fb950 14%,transparent)}",
      ".bo-wtag-off{color:var(--dsw-alias-label-tertiary,inherit);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.14))}",
      ".bo-rows{display:flex;flex-direction:column}",
      ".bo-row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px 20px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap}",
      ".bo-row:last-child{border-bottom:none}",
      ".bo-row>div:first-child{flex:1;min-width:190px}",
      ".bo-label{font-size:13px;line-height:19px}",
      ".bo-hint{color:var(--dsw-alias-label-tertiary);margin-top:3px;font-size:11.5px;line-height:17px}",
      ".bo-input,.bo-select{background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-primary);font-size:12.5px;height:28px;line-height:26px;padding:0 8px;min-width:180px;outline:none;font-family:inherit}",
      ".bo-input:focus-visible,.bo-select:focus-visible{border-color:var(--dsw-alias-brand-primary)}",
      ".bo-input.bo-wide{min-width:260px;width:100%;box-sizing:border-box}",
      ".bo-input.bo-num{min-width:88px;text-align:center}",
      "select.bo-input{color-scheme:light dark}",
      "select.bo-input option,select.bo-input optgroup{background-color:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a)}",
      ".bo-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2)}",
      ".bo-btn{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);border:none;border-radius:6px;font-size:12.5px;height:30px;padding:0 12px;cursor:pointer;font-family:inherit;white-space:nowrap}",
      ".bo-btn:disabled{opacity:.5;cursor:default}",
      // 键盘可达性（sidebar-account 同款纪律）：所有可点控件统一 focus-visible 轮廓
      ".bo-btn:focus-visible,.bo-btn2:focus-visible,.bo-chip:focus-visible,.bo-tab:focus-visible,.bo-wt-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary, #4c8bf5);outline-offset:2px}",
      ".bo-btn2{background:transparent;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}",
      ".bo-badge{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}",
      ".bo-badge[data-good]{color:#3fb950;border-color:rgba(63,185,80,.45)}",
      ".bo-badge[data-warn]{color:#d29922;border-color:rgba(210,153,34,.45)}",
      ".bo-badges{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 2px}",
      ".bo-ok{color:#3fb950;font-size:12px;line-height:18px;margin-top:8px;white-space:pre-line}",
      ".bo-err{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;margin-top:8px;white-space:pre-line}",
      ".bo-sub{margin:2px 0 6px 14px;padding:2px 0 2px 12px;border-left:2px solid var(--dsw-alias-border-l2);display:flex;flex-direction:column;gap:2px}",
      ".bo-winrow{display:flex;align-items:center;gap:8px;padding:6px 0;flex-wrap:wrap}",
      ".bo-winrow .bo-input{min-width:0}",
      ".bo-win-label{width:130px}",
      ".bo-win-time{width:76px;text-align:center}",
      ".bo-tabs{display:flex;gap:4px;padding:4px;border-radius:10px;background:rgba(127,127,127,.08);margin-top:12px}",
      ".bo-tab{flex:1;min-width:0;cursor:pointer;font:inherit;font-size:13px;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary)}",
      ".bo-tab:hover{background:rgba(127,127,127,.1)}",
      ".bo-tab[aria-selected=true]{background:rgba(127,127,127,.18);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}",
      ".bo-qr{display:flex;gap:14px;align-items:flex-start;margin-top:10px}",
      ".bo-qr img{width:150px;height:150px;border-radius:8px;background:#fff;padding:6px}",
      ".bo-out{white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);background:rgba(127,127,127,.08);border-radius:8px;padding:10px 12px;max-height:200px;overflow:auto;margin-top:10px}",
      /* v0.4.0 三区（侧栏面板 / 左下角 / 上方栏）—— token 全实证 */
      ".bo-page{height:100%;padding:16px 20px;overflow-y:auto}",
      ".bo-status{display:flex;gap:8px;align-items:center;margin-bottom:8px}",
      ".bo-status-t{font-size:13px;color:var(--dsw-alias-label-primary)}",
      ".bo-status-m{font-size:12px;color:var(--dsw-alias-label-tertiary)}",
      ".bo-status-err{color:var(--dsw-alias-label-tertiary);font-size:12px;margin-bottom:8px}",
      ".bo-dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none}",
      "[data-bo-dot]{display:inline-flex;align-items:center;font-size:11.5px;line-height:1.4;white-space:nowrap}",
      "[data-bo-sub-tools]{margin:10px 0 4px;display:flex;flex-direction:column;gap:6px}",
      "[data-bo-sub-timeline]{display:flex;flex-direction:column;gap:4px;margin-top:6px}",
      "[data-bo-sub-row]{display:flex;align-items:baseline;gap:8px;padding:4px 6px;border-radius:6px;background:rgba(127,127,127,.08)}",
      "[data-bo-sub-t]{font-variant-numeric:tabular-nums;font-size:11.5px;opacity:.7;min-width:44px}",
      "[data-bo-sub-text]{font-size:12.5px;line-height:1.5;flex:1}",
      "[data-bo-frame-btn]{font-size:11px;padding:1px 8px;border-radius:5px;border:1px solid currentColor;background:transparent;cursor:pointer;opacity:.75}",
      "[data-bo-frame-text]{font-size:11.5px;opacity:.85;font-style:italic}",
      // 账号卡对齐宿主侧栏标准卡片（sidebar-account :53-88 dsa-card 逐属性）：wrap 占满 + space-between + margin 0 2px 6px + radius/字号/字色用宿主变量——v0.4.6 排布规整整改（主人 2026-12-04 点名不规整）
      ".bo-wrap{width:100%;display:block}",
      ".bo-chip{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-width:0;margin:0 2px 6px;padding:6px 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:16px;cursor:pointer;transition:border-color .15s ease,background .15s ease}",
      ".bo-chip:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}",
      ".bo-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}",
      ".bo-main{display:flex;align-items:center;gap:6px;min-width:0;flex:1}",
      ".bo-rail{display:inline-flex;align-items:center;justify-content:center;min-width:32px;height:32px;padding:0 6px;border:none;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;position:relative}",
      ".bo-rail:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary)}",
      /* 「看过的视频」卡片网格（照 bili-scroll client.js:67-130 姿势，v0.4.3） */
      ".bo-wt-wrap{padding:12px 16px;overflow-y:auto;height:100%;box-sizing:border-box}",
      ".bo-wt-note{color:var(--dsw-alias-label-tertiary);font-size:13px;padding:12px 16px}",
      ".bo-wt-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}",
      ".bo-wt-chip{height:24px;padding:0 10px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}",
      ".bo-wt-chip.is-on{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);background:rgba(127,127,127,.12)}",
      ".bo-wt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}",
      ".bo-wt-day{margin-bottom:14px}",
      ".bo-wt-dayh{color:var(--dsw-alias-label-secondary);font-size:12px;padding:4px 0 8px;font-weight:600}",
      ".bo-wt-card{display:flex;flex-direction:column;border-radius:12px;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l1);overflow:hidden;text-decoration:none;transition:border-color .15s ease}",
      ".bo-wt-card:hover{border-color:var(--dsw-alias-border-l2)}",
      ".bo-wt-cover{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:var(--dsw-alias-bg-layer-2)}",
      ".bo-wt-cover-ph{background:var(--dsw-alias-bg-layer-2)}",
      ".bo-wt-t{color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;font-weight:600;padding:8px 10px 2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
      ".bo-wt-meta{color:var(--dsw-alias-label-tertiary);font-size:11.5px;padding:0 10px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".bo-wt-pager{display:flex;align-items:center;margin-top:12px}",
      ".bo-chip:focus-visible,.bo-tab:focus-visible{outline:1.5px solid var(--dsw-alias-brand-primary);outline-offset:1px}", // v0.5.0 键盘焦点可见（audit-ui-refs #ARIA）
      ".bo-icon{display:block}",
      ".bo-avatar{width:20px;height:20px;border-radius:50%;object-fit:cover;flex:none;box-shadow:0 1px 3px rgb(0 0 0 / 25%)}",
      ".bo-avatar-ph{width:20px;height:20px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground);font-size:11px}",
      ".bo-name{color:var(--dsw-alias-label-primary);font-size:12.5px;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".bo-lv{font-size:10px;line-height:14px;font-weight:600;padding:0 5px;border-radius:6px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground);flex:none}",
          "/* ══ R-06 F1 组件库 CSS：逐字取自 dsh-bili-pond client.js，bd→bo ══ */",
      // 2026-12-07 修（3100 试验场实测）：取料时漏掉了 pond `[data-bd-page], .pond {` 这行选择器，
      // 导致本段只剩「注释 + 一堆 --bo-* 声明 + 一个孤立的 }」，浏览器 CSS 解析器从第一个孤立
      // `}` 起把后面的规则全部丢弃 → [data-bo-list] 的 grid 不生效、卡片撑满全宽、头区无间距。
      // 补回作用域选择器（.bo-wrap 由旧面板仍在用，一并保留）。
      ":root, [data-bo-panel], .bo-wrap {",
      "  --bo-surface:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#1b1c1e));",
      "  --bo-surface-2:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));",
      "  --bo-input:var(--dsw-alias-bg-base,rgba(0,0,0,.18));",
      "  --bo-line:var(--dsw-alias-border-l1,rgba(128,128,128,.20));",
      "  --bo-line-2:var(--dsw-alias-border-l2,rgba(128,128,128,.34));",
      "  --bo-fg:var(--dsw-alias-label-primary,inherit);",
      "  --bo-fg-2:var(--dsw-alias-label-secondary,#c5c8cd);",
      "  --bo-fg-3:var(--dsw-alias-label-tertiary,#8b8f96);",
      "  --bo-accent:#2563eb;",
      "  --bo-ok:var(--dsw-alias-state-success-primary,#22c55e);",
      "  --bo-warn:var(--dsw-alias-state-warn-primary,#f59e0b);",
      "  --bo-err:var(--dsw-alias-state-error-primary,#ef4444);",
      "  --bo-hover:var(--dsw-alias-bg-overlay,rgba(128,128,128,.14));",
      "}",
      "[data-bo-row]{",
      "  display:flex;align-items:center;flex-wrap:wrap;gap:20px 16px;",
      "  padding:10px 0;min-height:44px;",
      "}",
      "[data-bo-row] + [data-bo-row]{border-top:1px solid var(--bo-line);}",
      "[data-bo-row-main]{flex:1 1 220px;min-width:0;}",
      "[data-bo-row-label]{font-size:13px;font-weight:500;line-height:19px;color:var(--bo-fg);}",
      "[data-bo-row-desc]{font-size:12px;line-height:18px;color:var(--bo-fg-3);margin-top:2px;}",
      "[data-bo-row-ctl]{flex:0 1 auto;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;max-width:100%;margin-left:auto;}",
      "[data-bo-row-ctl] > *{max-width:100%;}",
      "[data-bo-row][data-bo-stack]{flex-direction:column;align-items:stretch;gap:8px;}",
      "/* ⚠️ 纵向堆叠时 flex-basis 变成**高度**：上一条 base 规则的 flex:1 1 220px 会让标签块",
      " *    先占 220px 高（grow 还会再撑），输入框被顶到行底部 —— 2026-10-25 实测截图就是这个大空隙。",
      " *    ⇒ 堆叠行里两个子块都改成「按内容高度」，不参与伸缩。 */",
      "[data-bo-row][data-bo-stack] > [data-bo-row-main]{flex:0 0 auto;}",
      "/* ⚠️ 堆叠行的控件区改成整宽左对齐：base 那条 justify-content:flex-end 会让",
      " *    「输入框 + 按钮」这一组被推到右边、还在窄处挤成两行（工作区路径就是这样，2026-10-25 实测）。",
      " *    ⇒ 整宽、左起、不换行；输入框自己 flex:1 吃掉剩余宽度，「建模板」贴在它右边。 */",
      "[data-bo-row][data-bo-stack] > [data-bo-row-ctl]{flex:0 0 auto;width:100%;justify-content:flex-start;}",
      "[data-bo-row][data-bo-stack] [data-bo-row-ctl]{width:100%;}",
      "[data-bo-row][data-bo-stack] [data-bo-inline]{width:100%;justify-content:flex-start;flex-wrap:nowrap;}",
      "",
      "/* 级联子项：左侧竖线内缩 */",
      "[data-bo-sub]{padding-left:14px;border-left:2px solid var(--bo-line-2);margin:2px 0 6px;}",
      "[data-bo-sub] [data-bo-row]:first-child{border-top:0;}",
      "",
      "/* 分组分隔线（高级设置内部用） */",
      "[data-bo-divider]{height:1px;background:var(--bo-line);margin:6px 0;}",
      "",
      "/* ══ 控件：统一 32px 高 / 6px 圆角 / 13px 字号 ═══════════════════════════ */",
      "[data-bo-input],[data-bo-select],[data-bo-textarea]{",
      "  font-family:inherit;font-size:13px;color:var(--bo-fg);",
      "  background:var(--bo-input);",
      "  border:1px solid var(--bo-line-2);",
      "  border-radius:6px;",
      "  transition:border-color .12s ease;",
      "}",
      "[data-bo-input],[data-bo-select]{height:32px;padding:0 10px;}",
      "[data-bo-textarea]{",
      "  padding:7px 10px;line-height:19px;resize:vertical;min-height:80px;",
      "  width:100%;display:block;",
      "}",
      "[data-bo-sw]{",
      "  position:relative;flex:none;width:36px;height:20px;border-radius:10px;",
      "  border:1px solid transparent;padding:0;cursor:pointer;",
      "  background:var(--bo-line-2);transition:background .15s ease;",
      "}",
      "[data-bo-sw] i{",
      "  position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;",
      "  background:#fff;display:block;transition:left .15s ease;",
      "  box-shadow:0 1px 2px rgba(0,0,0,.28);",
      "}",
      "[data-bo-sw][data-on]{background:var(--bo-accent);}",
      "[data-bo-sw][data-on] i{left:18px;}",
      "[data-bo-sw]:focus-visible{outline:2px solid var(--bo-accent);outline-offset:2px;}",
      "[data-bo-sw][disabled]{opacity:.45;cursor:not-allowed;}",
      "[data-bo-metrics]{",
      "  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));",
      "  border:1px solid var(--bo-line);border-radius:10px;overflow:hidden;",
      "  background:var(--bo-surface);",
      "}",
      "/* 点赞 / 收藏这类格数不定的小指标：有几格就铺几格，关掉的那项不留半行空格 */",
      "[data-bo-metrics][data-bo-auto]{grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));}",
      "[data-bo-metric]{padding:11px 16px 12px;min-width:0;}",
      "[data-bo-metric] + [data-bo-metric]{border-left:1px solid var(--bo-line);}",
      "[data-bo-metric-label]{",
      "  font-size:11px;font-weight:400;letter-spacing:.02em;color:var(--bo-fg-3);",
      "  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
      "}",
      "[data-bo-metric-value]{",
      "  display:flex;align-items:center;gap:6px;margin-top:3px;",
      "  font-size:15px;font-weight:600;line-height:22px;",
      "  font-variant-numeric:tabular-nums;",
      "  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
      "}",
      "[data-bo-metric-value] i{width:6px;height:6px;border-radius:50%;background:var(--bo-fg-3);flex:none;display:block;}",
      "[data-bo-metric][data-tone=\"ok\"] [data-bo-metric-value] i{background:var(--bo-ok);}",
      "[data-bo-metric][data-tone=\"warn\"] [data-bo-metric-value] i{background:var(--bo-warn);}",
      "[data-bo-metric][data-tone=\"err\"] [data-bo-metric-value] i{background:var(--bo-err);}",
      "[data-bo-metric-value] span{overflow:hidden;text-overflow:ellipsis;}",
      "[data-bo-card]{",
      "  border:1px solid var(--bo-line);border-radius:10px;",
      "  background:var(--bo-surface);overflow:hidden;",
      "}",
      "[data-bo-card-head]{",
      "  display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;",
      "  padding:11px 16px;border-bottom:1px solid var(--bo-line);",
      "  background:var(--bo-surface-2);",
      "}",
      "[data-bo-card-title]{font-size:13px;font-weight:600;line-height:20px;}",
      "[data-bo-card-desc]{font-size:12px;line-height:18px;color:var(--bo-fg-3);}",
      "[data-bo-card-body]{padding:2px 16px 8px;}",
      "[data-bo-logfold]{margin:8px 0;}",
      "[data-bo-logfold-head]{",
      "  display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;",
      "  border:1px solid var(--bo-line);border-radius:6px;background:var(--bo-input);",
      "  font-size:12px;color:var(--bo-fg-2);cursor:pointer;text-align:left;",
      "  font-family:inherit;transition:background .12s;}",
      "[data-bo-logfold-head]:hover{background:var(--bo-surface-2);}",
      "[data-bo-logfold-caret]{flex:none;font-size:10px;color:var(--bo-fg-3);width:10px;}",
      "[data-bo-logfold-label]{flex:none;font-weight:500;}",
      "[data-bo-logfold-desc]{flex:1;min-width:0;color:var(--bo-fg-3);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      "[data-bo-logfold-hint]{flex:none;margin-left:auto;color:var(--bo-fg-3);font-size:11px;}",
      "/* ══ 预格式块（日志 / 报告） ══════════════════════════════════════════════ */",
      "[data-bo-pre]{",
      "  margin:4px 0 10px;padding:10px 12px;border-radius:8px;",
      "  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;",
      "  font-size:11px;line-height:17px;",
      "  white-space:pre-wrap;word-break:break-word;",
      "  max-height:220px;overflow:auto;",
      "  background:var(--bo-input);color:var(--bo-fg-2);",
      "  border:1px solid var(--bo-line);",
      "}",
      "[data-bo-fold]{",
      "  display:flex;align-items:center;gap:8px;width:100%;",
      "  padding:11px 16px;margin:0;",
      "  font-family:inherit;font-size:13px;font-weight:600;line-height:20px;",
      "  color:var(--bo-fg);text-align:left;cursor:pointer;",
      "  background:var(--bo-surface-2);border:0;border-bottom:1px solid transparent;",
      "  transition:background .12s ease;",
      "}",
      "[data-bo-fold]:hover{background:var(--bo-hover);}",
      "[data-bo-fold][data-open]{border-bottom-color:var(--bo-line);}",
      "[data-bo-fold] [data-bo-chev]{",
      "  flex:none;width:10px;height:10px;color:var(--bo-fg-3);",
      "  transition:transform .15s ease;",
      "}",
      "[data-bo-fold][data-open] [data-bo-chev]{transform:rotate(90deg);}",
      "[data-bo-fold] [data-bo-fold-extra]{",
      // 2026-12-07 修（3100 试验场实测）：这里原先是「{」开括号后直接接 6 行 --bo-* 变量、
      // 没有闭合——变量被当成上一条声明值吞掉，紧跟其后的 [data-bo-item] 起，所有规则被
      // CSS 解析器丢弃（[data-bo-list] 的 display:grid 因此不生效，卡片撑满全宽）。
      // 变量已由 :root 块统一定义，此处只补排版收口。
      "  font-size:12px;color:var(--bo-fg-3);",
      "}",

      "[data-bo-item]{display:flex;flex-direction:column;overflow:hidden;border-radius:12px;",
      "background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));",
      "border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));",
      "color:var(--dsw-alias-label-primary,inherit);}",
      "[data-bo-cover]{display:block;width:100%;aspect-ratio:16/9;height:auto;object-fit:cover;}",
      "[data-bo-player]{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}",
      "[data-bo-player-frame]{position:absolute;inset:0;width:100%;height:100%;border:0}",
  // ══ T3 悬浮播放窗（吸收自 dsh-bili-widget/lib/client.js 的 .dy-win/.dy-dragbar/.dy-resize）
  // widget 1173 行是完整播放器（队列/自动连播/历史/迷你专注）；这里只搬「可拖可缩的浮窗壳」，
  // 播放交给 B 站官方 iframe —— 不重写播放逻辑，也不抢主面板。
  "[data-bo-fab]{position:fixed;right:20px;bottom:20px;width:44px;height:44px;border-radius:50%;border:0;background:var(--bo-accent,#2563eb);color:#fff;font-size:16px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 22px rgba(0,0,0,.28);z-index:2147483000;}",
  "[data-bo-win]{position:fixed;z-index:2147483001;background:var(--dsw-alias-bg-layer-1,#16181c);border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));border-radius:12px;overflow:hidden;box-shadow:0 18px 48px rgba(0,0,0,.42);display:flex;flex-direction:column;min-width:320px;min-height:200px;}",
  "[data-bo-win-bar]{height:32px;flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:0 10px;background:var(--dsw-alias-bg-layer-2,#1c1f24);color:var(--dsw-alias-label-secondary,inherit);font-size:12px;cursor:move;touch-action:none;user-select:none;}",
  "[data-bo-win-title]{pointer-events:none;}",
  "[data-bo-win-min],[data-bo-win-close]{background:transparent;border:0;color:inherit;font:inherit;font-size:14px;line-height:1;padding:2px 6px;border-radius:6px;cursor:pointer;}",
  "[data-bo-win-min]{margin-left:auto;}",
  "[data-bo-win-min]:hover,[data-bo-win-close]:hover{background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.18));}",
  "[data-bo-win-body]{flex:1 1 auto;min-height:0;position:relative;background:#000;}",
  "[data-bo-win-frame]{position:absolute;inset:0;width:100%;height:100%;border:0;}",
  "[data-bo-win-resize]{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:se-resize;touch-action:none;}",
  "[data-bo-win-resize]::after{content:\"\";position:absolute;right:3px;bottom:3px;width:8px;height:8px;border-right:2px solid rgba(255,255,255,.45);border-bottom:2px solid rgba(255,255,255,.45);}",
  "[data-bo-qbar]{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 2px 2px;border-top:1px solid var(--bo-line,rgba(127,127,127,.18));margin-top:6px;font-size:12px;}",
  "[data-bo-fb]{font-size:12px;color:var(--bo-accent,#2563eb);padding-left:2px;}",
  "[data-bo-qbtn]{appearance:none;border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:12px;line-height:1;padding:5px 10px;border-radius:8px;cursor:pointer;}",
  "[data-bo-qbtn]:disabled{opacity:.4;cursor:not-allowed;}",
  "[data-bo-qbtn]:not(:disabled):hover{border-color:var(--bo-accent,#2563eb);color:var(--bo-accent,#2563eb);}",
  "[data-bo-qpos]{color:var(--dsw-alias-label-secondary,inherit);font-variant-numeric:tabular-nums;}",
      "[data-bo-item-body]{display:flex;flex-direction:column;gap:4px;padding:9px 11px;min-width:0;}",
      "[data-bo-item-t]{font-size:13px;line-height:18px;font-weight:600;",
      "color:var(--dsw-alias-label-primary,inherit);",
      "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}",
      "[data-bo-item-t] a{color:inherit;text-decoration:none;}",
      "[data-bo-item-t] a:hover{text-decoration:underline;}",
      "[data-bo-item-n]{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,inherit);margin:0;}",
      // 2026-12-07 修：本行原先缺收尾的「}」——从这条起，其后 [data-bo-panel]/[data-bo-list]/
      // [data-bo-cmt] 等全部规则被解析器吞进这条声明里，面板网格与头区排布因此整体失效。
      "[data-bo-item-why]{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,inherit);}",
    "[data-bo-item-ph]{aspect-ratio:16/9;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));border-radius:8px;width:100%;}",
    "[data-bo-msgflow]{display:flex;flex-direction:column;gap:6px;padding:8px 2px;}",
    "[data-bo-msg]{max-width:78%;padding:6px 10px;border-radius:12px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.14));font-size:12.5px;line-height:18px;word-break:break-word;}",
    "[data-bo-msg-me]{margin-left:auto;background:var(--dsw-alias-accent,var(--dsw-accent,#2563eb));color:#fff;}",
    "[data-bo-convs]{display:flex;flex-direction:column;gap:6px;}",
    "[data-bo-conv-avatar]{width:38px;height:38px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-accent,var(--dsw-accent,#2563eb));color:#fff;font-size:15px;font-weight:600;user-select:none;}", // T6
    "[data-bo-conv]{display:flex;flex-direction:row;align-items:center;gap:10px;padding:9px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));cursor:pointer;}",
    "[data-bo-conv] [data-bo-item-n]{flex-shrink:0;}",
    "[data-bo-badge]{padding:1px 6px;border-radius:999px;background:var(--dsw-alias-accent,var(--dsw-accent,#2563eb));color:#fff;font-size:10.5px;line-height:14px;font-weight:600;}",
    "[data-bo-detail]{display:flex;flex-direction:column;gap:10px;}",
    "[data-bo-cmt]{display:grid;grid-template-columns:36px 1fr;gap:10px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l1,var(--dsw-border,#333));}",
    "[data-bo-ph]{width:36px;height:36px;border-radius:50%;background:var(--dsw-alias-bg-layer-3,var(--dsw-bg,#222));color:var(--dsw-alias-label-secondary,var(--dsw-fg,#ccc));display:flex;align-items:center;justify-content:center;font-size:13px;}",
    "[data-bo-meta]{display:flex;flex-wrap:wrap;gap:10px;font-size:12px;color:var(--dsw-alias-label-secondary,var(--dsw-fg,#999));}",
    "/* --- F3b: panel shell / list grid / chips / states (list+chip copied from dsh-bili-scroll :115/:139-143, rest self-written) --- */",
    "/* T1 2026-12-08：面板自限高滚动——[data-bo-panel] 高 1974px 视口 808 主区滚不动（宿主 main 对 slot 内容裁切）；",
    "   改 flex column + max-height(calc(100vh - 96px)) + tab-body min-height:0/overflow-y:auto 全链（scroll :109 内部滚动姿势佐证；禁 position:fixed per R-14）*/",
    "[data-bo-panel]{max-width:760px;margin:0 auto;padding:12px 2px;display:flex;flex-direction:column;max-height:calc(100vh - 96px);}",
    "[data-bo-panel-head]{display:flex;align-items:center;gap:8px;margin:0 0 10px;flex:none;}",
    "[data-bo-tabs]{display:flex;gap:6px;flex:none;flex-wrap:wrap;}",
    "[data-bo-panel-title]{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);margin:0;}",
    "[data-bo-panel-refresh]{align-self:flex-start;cursor:pointer;font:inherit;font-size:12px;padding:6px 12px;border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);}",
    "[data-bo-panel-refresh]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",
    "[data-bo-tab-body]{margin-top:10px;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;}",
    "/* T2: B 站样式分页条（自创）——居中与列表同宽 */",
    "[data-bo-pager]{display:flex;justify-content:center;align-items:center;gap:6px;margin:14px 0 4px;flex-wrap:wrap;}",
    "[data-bo-pg]{min-width:32px;height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--bo-line,rgba(128,128,128,.2));background:transparent;color:var(--bo-fg,inherit);cursor:pointer;font:inherit;font-size:13px;}",
    "[data-bo-pg]:hover{background:var(--bo-surface-2,rgba(128,128,128,.08));}",
    "[data-bo-pg][data-cur=true]{background:var(--dsw-alias-accent,var(--dsw-accent,#2563eb));color:#fff;border-color:transparent;}",
    "[data-bo-pg-gap]{cursor:pointer;color:var(--dsw-alias-label-secondary,inherit);font-size:13px;padding:0 4px;}",

    "[data-bo-list]{margin:10px 0 0;max-height:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;}",
    "[data-bo-chips]{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;}",
    "[data-bo-chip]{align-self:flex-start;cursor:pointer;white-space:nowrap;font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;",
    "border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));background:transparent;",
    "color:var(--dsw-alias-label-secondary,inherit);}",
    "[data-bo-chip]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",
    "[data-bo-chip][aria-selected=true]{color:var(--dsw-alias-label-primary,inherit);",
    "border-color:var(--dsw-alias-brand-primary,rgba(76,141,255,.6));",
    "background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4c8dff) 16%,transparent);}",
    "[data-bo-empty]{padding:24px 0;text-align:center;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit);}",
    "[data-bo-note]{padding:10px 12px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,inherit);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));border-radius:10px;}",
    "[data-bo-probe]{display:none !important;}",
      "[data-bo-clickable]{cursor:pointer;transition:border-color .12s,background .12s;}",
      "[data-bo-clickable]:hover{border-color:var(--dsw-alias-brand-primary,rgba(76,141,255,.5));",
      "background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",
      "[data-bo-tabs]{display:flex;gap:4px;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));}",
      "[data-bo-tab]{flex:1;min-width:0;cursor:pointer;font:inherit;font-size:13px;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);}",
      "[data-bo-tab]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",
      "[data-bo-tab][aria-selected=true]{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.18));color:var(--dsw-alias-label-primary,inherit);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12);}",
      // T5 兴趣 chips：胶囊小按钮，选中填品牌色。「全部」也走同一套，不特殊化。
      "[data-bo-interests]{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 8px;}",
      "[data-bo-interest]{appearance:none;border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:12px;line-height:1;padding:5px 10px;border-radius:999px;cursor:pointer;}",
      // chip 的强调色用 --bo-accent（#2563eb），不用 --dsw-alias-brand-primary —— 这个宿主主题下它是 #f9fafb（近白），
      // 选中态会变成白底白字（2026-12-08 3100 实机抓到的）
      "[data-bo-interest]:hover{border-color:var(--bo-accent,#2563eb);color:var(--bo-accent,#2563eb);}",
      "[data-bo-interest][aria-selected=\"true\"]{background:var(--bo-accent,#2563eb);border-color:var(--bo-accent,#2563eb);color:#fff;}",
      // 侧栏图标的可点击外壳（R-15 排障时加的，当时漏了样式）
      "[data-bo-nav]{display:inline-flex;align-items:center;justify-content:center;border-radius:6px;padding:2px;}",
      "[data-bo-nav]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",
      "[data-bo-nav]:focus-visible{outline:2px solid var(--bo-accent);outline-offset:1px;}",
      ".bo-pet{position:relative;display:inline-flex;width:56px;height:56px;flex:none}",
      ".bo-pet img{width:100%;height:100%;object-fit:contain}",
      ".bo-pet-badge{position:absolute;top:-4px;right:-6px;min-width:18px;height:18px;line-height:18px;padding:0 4px;border-radius:9px;background:#e54545;color:#fff;font-size:11px;text-align:center;box-sizing:border-box}",
].join("\n");

    const inject = ["slots", "layout"];
    const NS = "bili-one";

    async function api(method, path, body) {
      const res = await fetch(API + path, {
        method,
        credentials: "same-origin", // v0.5.0 显式同源凭证（audit-ui-refs #HTTP）
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok || !data || data.ok === false) {
        const why401 = res.status === 401 ? "（未登录 / 没权限）" : res.status === 403 ? "（被宿主拦了）" : "";
        throw new Error((data && (data.error || data.why)) || `${method} ${path} 失败（HTTP ${res.status}）${why401}`);
      }
      return data;
    }

    function getPath(obj, path) {
      let cur = obj;
      for (const k of path) cur = cur == null ? undefined : cur[k];
      return cur;
    }
    function setPath(obj, path, value) {
      const next = { ...obj };
      let cur = next;
      for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]] = { ...(cur[path[i]] || {}) };
      cur[path[path.length - 1]] = value;
      return next;
    }

    /* ══ 组件库：逐字取自 dsh-bili-pond client.js:449-541（R-06 F1，bd→bo） ══ */
    function Chevron() {
      return h('svg', {
        'data-bo-chev': '', viewBox: '0 0 10 10', width: 10, height: 10,
        fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }, h('path', { d: 'M3.5 1.5L7 5l-3.5 3.5' }))
    }

    function Switch({ on, onChange, disabled }) {
      return h('button', {
        'data-bo-sw': '',
        'data-on': on ? '' : undefined,
        disabled: Boolean(disabled),
        role: 'switch',
        'aria-checked': on ? 'true' : 'false',
        title: on ? '已开启' : '已关闭',
        onClick: () => { if (!disabled) onChange(!on) },
      }, h('i'))
    }

    /**
     * 标签区：`hint` 并到标签同一行（灰、12px），`desc` 才是独占第二行的那句。
     * ⭐ 2026-10-25：设置页一行原来固定 ~60px 高，一半是「说明独占一行」撑出来的。
     *    短说明（「0 = 不限」「硬顶 10」这种）改走 hint，行高落到 ~38px。
     */
    function rowLabel(label, hint, desc) {
      return h('div', { 'data-bo-row-main': '' },
        h('div', { 'data-bo-row-label': '' },
          label,
          hint ? h('span', { 'data-bo-row-hint': '' }, ` · ${hint}`) : null),
        desc ? h('div', { 'data-bo-row-desc': '' }, desc) : null)
    }

    /** 一行：左标签/说明，右控件 */
    function Row({ label, desc, hint, children }) {
      return h('div', { 'data-bo-row': '' },
        rowLabel(label, hint, desc),
        children ? h('div', { 'data-bo-row-ctl': '' }, children) : null)
    }

    /* 云端 ASR 配置（矩阵 :197）：硅基流动 / 自建 OpenAI 兼容转写，存 ~/.dsh/asr.json */
    function AsrConfig() {
      const [v, setV] = React.useState(null);
      const [mode, setMode] = React.useState("siliconflow");
      const [baseUrl, setBaseUrl] = React.useState("");
      const [model, setModel] = React.useState("");
      const [key, setKey] = React.useState("");
      const [start, setStart] = React.useState("");
      const [note, setNote] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      const load = () => api("GET", "/asr").then((r) => {
        setV(r);
        if (r.mode === "custom") { setMode("custom"); setBaseUrl(r.baseUrl || ""); setModel(r.model || ""); setStart((r.start || []).join(" ")); }
        else if (r.mode === "siliconflow") setMode("siliconflow");
      }).catch((e) => setNote("读配置失败：" + (e && e.message ? e.message : e)));
      React.useEffect(() => { load(); }, []);
      const save = () => {
        setBusy(true);
        api("POST", "/asr/save", { mode, baseUrl, model, key, start: start.split(/\s+/).filter(Boolean) })
          .then((r) => { setV(r); setKey(""); setNote("已保存（重启后也生效）"); })
          .catch((e) => setNote("保存失败：" + (e && e.message ? e.message : e)))
          .finally(() => setBusy(false));
      };
      const test = () => { setBusy(true); api("POST", "/asr/test").then((r) => setNote((r.ok ? "✓ " : "✗ ") + (r.message || "") + (r.ms != null ? "（" + r.ms + "ms）" : ""))).catch((e) => setNote("测不了：" + (e && e.message ? e.message : e))).finally(() => setBusy(false)); };
      const clear = () => { if (!window.confirm("清除云端 ASR 配置？（原配置改名为 asr.json.bak，可恢复）")) return; api("POST", "/asr/clear").then((r) => { setV(r); setKey(""); setNote("已清除"); }).catch((e) => setNote("清除失败：" + (e && e.message ? e.message : e))); };
      const stTxt = v ? (v.configured ? "现在生效：" + (v.mode === "siliconflow" ? "硅基流动" : v.baseUrl) + (v.hasKey ? "（已填 Key）" : "") : "现在是本地 whisper；想用云端转写就在这里配") : "…";
      return h("div", { className: "bo-group", style: { marginTop: 12 } }, "云端 ASR（硅基流动 / 自建）",
        h("div", { className: "bo-hint" }, stTxt),
        h(Row, { label: "方式", children: h("select", { className: "bo-input bo-wide", value: mode, onChange: (e) => setMode(e.target.value) },
          h("option", { value: "siliconflow" }, "硅基流动（填 API Key 就能用）"),
          h("option", { value: "custom" }, "自建 / 本机 OpenAI 兼容服务")) }),
        mode === "custom" ? h(Row, { label: "服务地址", hint: "如 http://127.0.0.1:8000/v1", children: h("input", { className: "bo-input bo-wide", type: "text", value: baseUrl, placeholder: "http://127.0.0.1:8000/v1", onChange: (e) => setBaseUrl(e.target.value) }) }) : null,
        mode === "custom" ? h(Row, { label: "模型名", children: h("input", { className: "bo-input bo-wide", type: "text", value: model, placeholder: "whisper-1", onChange: (e) => setModel(e.target.value) }) }) : null,
        h(Row, { label: "API Key", hint: mode === "siliconflow" ? (v && v.hasKey ? "已存着；留空不改" : "去 cloud.siliconflow.cn 拿一个") : "本机服务一般不用填", children: h("input", { className: "bo-input bo-wide", type: "password", value: key, placeholder: v && v.hasKey ? "已保存（不显示）；留空不改" : "", onChange: (e) => setKey(e.target.value) }) }),
        mode === "custom" ? h(Row, { label: "自动启动命令", hint: "空格分隔，如 python server.py；留空 = 不自动启动", children: h("input", { className: "bo-input bo-wide", type: "text", value: start, placeholder: "python server.py", onChange: (e) => setStart(e.target.value) }) }) : null,
        h("div", { className: "bo-actions" },
          h("button", { className: "bo-btn", disabled: busy, onClick: save }, busy ? "…" : "保存"),
          h("button", { className: "bo-btn2 bo-btn", disabled: busy, onClick: test }, "测一次"),
          h("button", { className: "bo-btn2 bo-btn", disabled: busy, onClick: clear }, "清除")),
        note ? h("div", { className: "bo-hint" }, note) : null,
      );
    }

    /** 一行：开关型 */
    function SwitchRow({ label, desc, hint, on, onChange, disabled }) {
      return h(Row, { label, desc, hint },
        h(Switch, { on, onChange, disabled }))
    }

    /** 一行：长控件占满（textarea / 日志等） */
    function StackRow({ label, desc, hint, children }) {
      return h('div', { 'data-bo-row': '', 'data-bo-stack': '' },
        (label || hint || desc) ? rowLabel(label, hint, desc) : null,
        h('div', { 'data-bo-row-ctl': '' }, children))
    }

    /** 两列并排：把「每轮 X / 每天 Y」这种成对的短行合成一行 */
    function Pair({ children }) {
      return h('div', { 'data-bo-pair': '' }, children)
    }

    /** 分组分隔线（高级设置里把几组分开用，不是空 div 拼的） */
    function Divider() {
      return h('div', { 'data-bo-divider': '', role: 'separator' })
    }

    /** 分组卡片：标题栏 + 正文 */
    function Card({ title, desc, children, wide }) {
      return h('div', { 'data-bo-card': '', 'data-bo-wide': wide ? '' : undefined },
        (title || desc) ? h('div', { 'data-bo-card-head': '' },
          title ? h('div', { 'data-bo-card-title': '' }, title) : null,
          desc ? h('div', { 'data-bo-card-desc': '' }, desc) : null) : null,
        h('div', { 'data-bo-card-body': '' }, children))
    }

    /**
     * ⭐ 可折叠日志块（2026-10-20）
     *    安装日志 / 转写日志都是原始终端输出，默认收起来 —— 平时不看，出问题才展开。
     *    保持 <pre> 原样显示（不做 markdown 渲染：日志里的 * | # 会被误解析）。
     */
    function LogFold({ label, desc, text, open, onToggle }) {
      if (!text) return null
      return h('div', { 'data-bo-logfold': '' },
        h('button', {
          'data-bo-logfold-head': '', 'data-open': open ? '' : undefined,
          onClick: onToggle,
        },
          h('span', { 'data-bo-logfold-caret': '' }, open ? '▾' : '▸'),
          h('span', { 'data-bo-logfold-label': '' }, label),
          desc ? h('span', { 'data-bo-logfold-desc': '' }, desc) : null,
          h('span', { 'data-bo-logfold-hint': '' }, open ? '收起' : '展开')),
        open ? h('pre', { 'data-bo-pre': '' }, text) : null)
    }

    /** 指标格 */
    function Metric({ label, value, tone }) {
      return h('div', { 'data-bo-metric': '', 'data-tone': tone || undefined },
        h('div', { 'data-bo-metric-label': '' }, label),
        h('div', { 'data-bo-metric-value': '' }, h('i'), h('span', null, value)))
    }

    /* ── 字段表（whale 的 FIELDS 唯一真相；谷时段表格单独成组，不进这张表） ── */
    const GROUPS = ["刷站", "挑片", "互动闸", "私信与@", "动态分享", "理由与模型", "值班", "心情", "记忆日记", "随叫随到", "运行环境", "通知"];
    const FIELDS = [
      { group: "刷站", kind: "switch", path: ["enabled"], label: "到谷时自动刷", hint: "关了就只能手动派轮" },
      { group: "刷站", kind: "number", path: ["perDay"], label: "每天最多几轮", hint: "0 = 不自动刷（手动仍然可以）" },
      { group: "刷站", kind: "select", path: ["autoMode"], label: "刷站模式", hint: "valley=只在谷时段自动刷；manual=手动；always=任何时候都自动", options: ["manual", "valley", "always"] },
      { group: "刷站", kind: "number", path: ["perScan"], label: "每轮挑几条", hint: "一轮扫描候选池吃几条视频" },
      { group: "刷站", kind: "number", path: ["gapMin"], label: "两轮间隔（分钟）", hint: "自动刷两轮之间至少隔多久" },
      { group: "挑片", kind: "list", path: ["interests"], label: "兴趣方向", hint: "逗号分隔，如 单机游戏, 动画（吸收自 dsh-bili-jar 的兴趣轴；今日页按这些词过滤推荐流，留空=不过滤）" },
      { group: "挑片", kind: "number", path: ["minViews"], label: "播放量下限", hint: "低于这个播放量的视频跳过（0=不限）" },
      { group: "挑片", kind: "number", path: ["candMinViews"], label: "候选池入池门槛", hint: "被动沉淀候选条的最低播放量（默认 10000）" },
      { group: "挑片", kind: "number", path: ["minAgeDays"], label: "最旧可挑天数", hint: "只挑最近 N 天内发布的（0=不限）" },
      { group: "互动闸", kind: "select", path: ["deleteMode"], label: "看完的视频处理", hint: "recycle=回收站（默认）；smart=按天数清理旧文件；permanent=直接删除（watch lib/recycle.mjs 同款守卫）", options: ["recycle", "smart", "permanent"] },
      { group: "互动闸", kind: "switch", path: ["autoComment"], label: "允许自动发言", hint: "默认关 —— 发出去的东西由它自己把关，但开关在你手里" },
      { group: "互动闸", kind: "text", path: ["mentionName"], label: "评论署名", hint: "自动评论落款用的名字（@回复里也用它认你）" },
      { group: "互动闸", kind: "number", path: ["commentPerRound"], label: "每轮最多几条评论", hint: "一轮派活里的发言上限" },
      { group: "互动闸", kind: "text", path: ["guardWhitelist"], label: "守护白名单", hint: "bili_guard 默认只留下的 uid（空格/逗号分隔）；留空=不限" },
      { group: "互动闸", kind: "select", path: ["tripleMode"], label: "三连模式", hint: "off=不三连；写回开关在下面单独控制", options: ["off", "like", "coin", "fav", "like_fav", "triple"] },
      { group: "互动闸", kind: "number", path: ["tripleCoin"], label: "投币枚数", hint: "1 或 2（B 站上限 2）" },
      { group: "互动闸", kind: "switch", path: ["enableLikeWrites"], label: "允许点赞写回", hint: "关闭时点赞只记账不真写（写闸三开关之一）" },
      { group: "互动闸", kind: "switch", path: ["enableFavoriteWrites"], label: "允许收藏写回", hint: "关闭时收藏只记账不真写" },
      { group: "互动闸", kind: "switch", path: ["enableCoinWrites"], label: "允许投币写回", hint: "关闭时投币只记账不真写" },
      { group: "私信与@", kind: "select", path: ["dmMode"], label: "私信模式", hint: "off=不收不发；only=只发；both=收发都开", options: ["off", "only", "both"] },
      { group: "私信与@", kind: "number", path: ["dmUid"], label: "私信对象 mid", hint: "0=发给登录账号自己；填谁的 mid 就发给谁" },
      { group: "私信与@", kind: "switch", path: ["inboxOn"], label: "守护 @ 回复", hint: "有人 @/回复时按下面的节奏补回应" },
      { group: "私信与@", kind: "switch", path: ["inboxOnceOnly"], label: "每条只回一次", hint: "同一条提醒不重复追问" },
      { group: "私信与@", kind: "number", path: ["inboxMaxRemind"], label: "最多提醒几次", hint: "单条提醒的补唤上限" },
      { group: "私信与@", kind: "number", path: ["inboxPerDay"], label: "每天回应上限", hint: "一天最多补几次 @ 回应" },
      { group: "动态分享", kind: "switch", path: ["dynamicOn"], label: "允许自发动态", hint: "浏览后有值得公开分享的感想时发布" },
      { group: "动态分享", kind: "number", path: ["dynamicPerDay"], label: "每天动态上限", hint: "一天最多发几条" },
      { group: "动态分享", kind: "number", path: ["dynamicGapMin"], label: "两条间隔（分钟）", hint: "防止连发刷屏" },
      { group: "动态分享", kind: "switch", path: ["shareOn"], label: "分享前先给你过目", hint: "开启后动态先私信给你确认再发（whale share 前置检查降级版）" },
      { group: "动态分享", kind: "number", path: ["shareTimes"], label: "确认等待（分钟）", hint: "超过这个时间没等到确认就先不发" },
      { group: "动态分享", kind: "text", path: ["shareGroups"], label: "确认提示词", hint: "私信里问你的那句话" },
      { group: "记忆日记", kind: "switch", path: ["memoryOn"], label: "记忆沉淀", hint: "把刷过的东西记进手账（note/memory）" },
      { group: "记忆日记", kind: "number", path: ["memoryRefreshMin"], label: "记忆刷新间隔（分钟）", hint: "多久整理一次候选池" },
      { group: "记忆日记", kind: "switch", path: ["diaryOn"], label: "写刷站日记", hint: "每天一份浏览小结" },
      { group: "记忆日记", kind: "switch", path: ["diaryPrivateOn"], label: "日记含私密内容", hint: "关闭后日记只写公开浏览的部分" },
      { group: "记忆日记", kind: "switch", path: ["humanityOn"], label: "人味处理", hint: "发出去的评论/动态先过人味改写（humanism 血统）" },
      { group: "记忆日记", kind: "text", path: ["ownerName"], label: "主人称呼", hint: "它怎么称呼你（写进日记与消息）" },
      { group: "随叫随到", kind: "switch", path: ["watchOn"], label: "随叫随到总开关", hint: "值班轮守着这个会话" },
      { group: "随叫随到", kind: "switch", path: ["watchDm"], label: "盯私信", hint: "新私信当作唤醒词" },
      { group: "随叫随到", kind: "switch", path: ["watchAt"], label: "盯 @", hint: "被 @ 当作唤醒词" },
      { group: "随叫随到", kind: "number", path: ["watchInterval"], label: "值班轮询（秒）", hint: "多久看一次有没有人叫" },
      { group: "运行环境", kind: "text", path: ["pythonPath"], label: "python 路径", hint: "留空用 PATH 里的；跑 MCP 桥用的" },
      { group: "运行环境", kind: "text", path: ["ytdlpPath"], label: "yt-dlp 路径", hint: "留空用 PATH 里的；下片源用的" },
      { group: "运行环境", kind: "text", path: ["dataDir"], label: "数据目录", hint: "凭据/候选池/日志的存放地；留空用默认" },
      { group: "运行环境", kind: "text", path: ["workspace"], label: "「看过的视频」限定工作区", hint: "填工作区路径后只有该工作区的会话显示刷站 tab；留空不限制（scroll index.js:3010 同款）" },
      { group: "运行环境", kind: "text", path: ["subProvider"], label: "子代理 provider", hint: "派轮扫描用的模型商；留空跟宿主走" },
      { group: "运行环境", kind: "text", path: ["subModel"], label: "子代理 model", hint: "派轮扫描用的模型 id" },
      { group: "运行环境", kind: "number", path: ["maxMediaSeconds"], label: "看片预算（秒）", hint: "0=不限；单次派活看视频的总秒数上限（humanism maxMediaSeconds）" },
      { group: "运行环境", kind: "number", path: ["maxReadTokens"], label: "读稿预算（token）", hint: "单次派活读字幕/简介的 token 上限" },
      { group: "运行环境", kind: "number", path: ["watchFrames"], label: "抽帧数", hint: "看视频时抽几帧画面（默认 8）" },
      { group: "运行环境", kind: "select", path: ["watchDetail"], label: "看片画质", hint: "low 省钱 / med 均衡 / high 认字", options: ["low", "med", "high"] },
      { group: "运行环境", kind: "select", path: ["reportLevel"], label: "战报详略", hint: "full=全量 / brief=只报重点 / off=不报", options: ["full", "brief", "off"] },
      { group: "通知", kind: "select", path: ["notifyType"], label: "通知方式", hint: "off=不推；webhook=推到网址；command=跑本地命令", options: ["off", "webhook", "command"] },
      { group: "通知", kind: "text", path: ["notifyUrl"], label: "webhook 地址", hint: "notifyType=webhook 时用" },
      { group: "通知", kind: "text", path: ["notifyCmd"], label: "通知命令", hint: "notifyType=command 时用（收到通知就跑这条）" },
      /* 补齐：config.mjs DEFAULTS 全部键（windows 由上面的时段编辑器自绘） */
      { group: "刷站", kind: "switch", path: ["noon"], label: "中午窗口开", hint: "旧两槽版中午窗口开关（windows 为空时生效）" },
      { group: "刷站", kind: "switch", path: ["night"], label: "夜间窗口开", hint: "旧两槽版夜间窗口开关" },
      { group: "刷站", kind: "text", path: ["noonWindow"], label: "中午窗口时段", hint: "HH:MM-HH:MM，旧两槽版" },
      { group: "刷站", kind: "text", path: ["nightWindow"], label: "夜间窗口时段", hint: "HH:MM-HH:MM，跨零点写 18:00-09:00" },
      { group: "挑片", kind: "number", path: ["shownRounds"], label: "重复抑制轮数", hint: "最近 N 轮推荐过的片子不再原样再给（0=关）" },
      { group: "互动闸", kind: "number", path: ["deepTalkLimit"], label: "深聊审查上限", hint: "同人同视频来回聊满这么多轮就审一次（0=关）" },
      { group: "互动闸", kind: "switch", path: ["favAuto"], label: "刷完自动收藏", hint: "本轮挑中的「值得看」自动收藏" },
      { group: "互动闸", kind: "number", path: ["favAutoPerDay"], label: "自动收藏每日上限", hint: "0=关" },
      { group: "互动闸", kind: "switch", path: ["enableHistoryWrites"], label: "允许自动写观看历史", hint: "写闸开关之一" },
      { group: "私信与@", kind: "switch", path: ["inboxWatchOn"], label: "守评论区（未读总数）", hint: "每 inboxGapMin 分钟看一眼未读总数，比上次多就通知" },
      { group: "私信与@", kind: "number", path: ["inboxGapMin"], label: "守评论区间隔（分钟）", hint: "多久查一次未读总数" },
      { group: "动态分享", kind: "switch", path: ["dynamicAutoOn"], label: "到点自动发动态", hint: "3 小时窗一天一次" },
      { group: "动态分享", kind: "text", path: ["dynamicTime"], label: "发动态起点 HH:MM", hint: "之后 3 小时窗内派一次" },
      { group: "理由与模型", kind: "switch", path: ["explainOn"], label: "写推荐理由", hint: "给推荐片单写「为什么推这条」（/explain）" },
      { group: "理由与模型", kind: "text", path: ["reasonStyle"], label: "理由语气风格", hint: "留空=默认" },
      { group: "理由与模型", kind: "password", path: ["apiKey"], label: "DeepSeek API Key", hint: "留空=回落宿主当前模型；只存本机 config.json" },
      { group: "理由与模型", kind: "text", path: ["apiBase"], label: "API 地址", hint: "OpenAI 兼容，默认 https://api.deepseek.com" },
      { group: "理由与模型", kind: "text", path: ["apiModel"], label: "模型名", hint: "默认 deepseek-chat" },
      { group: "值班", kind: "text", path: ["dutyProfile"], label: "值班 profile", hint: "留空=值班专用 bili-duty" },
      { group: "值班", kind: "text", path: ["dutyModelProvider"], label: "值班模型 provider", hint: "留空跟宿主" },
      { group: "值班", kind: "text", path: ["dutyModelName"], label: "值班模型名", hint: "留空跟宿主" },
      { group: "值班", kind: "text", path: ["dutyMcpScript"], label: "MCP 脚本路径", hint: "值班子进程用的 MCP 桥脚本；留空用默认" },
      { group: "值班", kind: "text", path: ["dutyDshCli"], label: "DSH CLI 路径", hint: "留空自动找" },
      { group: "值班", kind: "switch", path: ["dutyAuto"], label: "自动值班总开关", hint: "60s tick 过闸后自动起一轮" },
      { group: "值班", kind: "number", path: ["dutyPerDayMax"], label: "今日挑满多少条后停派", hint: "0=不看这条" },
      { group: "值班", kind: "number", path: ["dutyRunsPerDay"], label: "每天最多自动值班轮数", hint: "0=不限" },
      { group: "值班", kind: "number", path: ["dutyGapMin"], label: "两轮值班间隔（分钟）", hint: "最小 15" },
      { group: "值班", kind: "switch", path: ["dutyValleyOnly"], label: "只在谷时值班", hint: "只在谷时窗口内自动值班" },
      { group: "值班", kind: "switch", path: ["dutyNoon"], label: "值班中午窗口", hint: "12:00-14:00 一天只排一轮" },
      { group: "值班", kind: "switch", path: ["dutyNight"], label: "值班夜间窗口", hint: "18:00-09:00" },
      { group: "心情", kind: "number", path: ["moodHalfLifeHours"], label: "心情半衰（小时）", hint: "隔多久情绪回落一半" },
      { group: "心情", kind: "number", path: ["moodTrigger"], label: "心情触发阈值", hint: "到多少开始影响行为" },
      { group: "心情", kind: "number", path: ["moodRearm"], label: "心情解除阈值", hint: "回落到多少才重新计数" },
      { group: "运行环境", kind: "text", path: ["activeAccount"], label: "当前账号名", hint: "credentials/<名>.json；留空=旧行为直读 bili_credential.json" },
      { group: "运行环境", kind: "textarea", path: ["promptOverrides"], label: "提示词模板覆盖（JSON）", hint: "六个模板 {scan,watch,guard,review,batchReply,duty} 的本地覆盖，{{name}} 占位；留空=全部内置", rows: 5 },
      { group: "运行环境", kind: "number", path: ["asrPerDay"], label: "本地 ASR 每日上限", hint: "0=不限；到上限自动熔断" },
      { group: "运行环境", kind: "text", path: ["writePolicyPath"], label: "写授权书路径", hint: "人类授权写入的授权书 JSON 路径；留空=不启用第二层门控" },
    ];

    /* ── 谷时段编辑器（v0.4.9：后端 cfg.windows 已接通，这里负责增删/单独开关/改时间） ── */
    const DEFAULT_WINDOWS = [
      { label: "中午谷时", start: "12:00", end: "14:00", off: false },
      { label: "晚上谷时", start: "18:00", end: "09:00", off: false },
    ];
    function WindowsEditor({ list, onChange }) {
      const rows = Array.isArray(list) ? list : [];
      const upd = (i, patch) => onChange(rows.map((w, k) => (k === i ? Object.assign({}, w, patch) : w)));
      const del = (i) => {
        const next = rows.filter((_, k) => k !== i);
        // 删空时留一条「全部关闭」占位：空数组会被后端当成"没配过"回退旧两槽，反而又开了
        onChange(next.length ? next : [{ label: "（已全部关闭）", start: "00:00", end: "00:00", off: true }]);
      };
      const add = () => onChange(rows.concat([{ label: "时段 " + (rows.length + 1), start: "12:00", end: "14:00", off: false }]));
      return h("div", { className: "bo-sub" },
        rows.length === 0
          ? h("div", { className: "bo-note" }, "没有自定义时段：工作日不会自动刷（周末仍全天算谷时）。点下面「添加时段」建一个，或把「自动刷」改成 always。")
          : null,
        rows.map((w, i) =>
          h("div", { key: "win-" + i, className: "bo-row", style: { gap: 6, alignItems: "center", flexWrap: "wrap" } },
            h("input", { className: "bo-input", style: { width: 92 }, value: w.label || "", placeholder: "名称", "aria-label": "时段名称", onChange: (e) => upd(i, { label: e.target.value }) }),
            h("input", { className: "bo-input", type: "time", style: { width: 86 }, value: w.start || "12:00", "aria-label": "开始时间", onChange: (e) => upd(i, { start: e.target.value }) }),
            h("span", { className: "bo-note", style: { lineHeight: "28px" } }, "到"),
            h("input", { className: "bo-input", type: "time", style: { width: 86 }, value: w.end || "14:00", "aria-label": "结束时间", onChange: (e) => upd(i, { end: e.target.value }) }),
            h(Switch, { on: w.off !== true, onChange: (on) => upd(i, { off: !on }) }),
            h("button", { className: "bo-btn2 bo-btn", onClick: () => del(i), title: "删除这个时段" }, "删"),
          ),
        ),
        h("div", { style: { marginTop: 6 } },
          h("button", { className: "bo-btn2 bo-btn", onClick: add }, "+ 添加时段"),
        ),
        h("div", { className: "bo-note", style: { marginTop: 4 } }, "跨零点：开始 18:00、结束 09:00。开关关掉=这一段不生效；全关=工作日不自动刷。改完点下面「保存」。"),
      );
    }
    /** 全部设置的 JSON 直改（调试用）：文本与 cfg 保持同步，解析失败只提示不动 cfg */
    function JsonEditor({ cfg, onApply }) {
      const [text, setText] = useState("");
      const [note, setNote] = useState("");
      const last = useRef("");
      useEffect(() => {
        const pretty = JSON.stringify(cfg || {}, null, 2);
        if (last.current !== pretty) {
          last.current = pretty;
          setText(pretty);
        }
      }, [cfg]);
      const apply = () => {
        try {
          const next = JSON.parse(text);
          if (!next || typeof next !== "object" || Array.isArray(next)) {
            setNote("要一个对象（{...}），不是数组或别的");
            return;
          }
          onApply(next);
          setNote("已应用到上面的表单，记得点「保存」");
        } catch (e) {
          setNote("JSON 解析失败：" + String((e && e.message) || e));
        }
      };
      return h("div", { className: "bo-sub", "data-bo-json-editor": "" },
        h("textarea", {
          className: "bo-input bo-wide",
          rows: 8,
          spellCheck: false,
          value: text,
          "aria-label": "整份设置 JSON",
          onChange: (e) => setText(e.target.value),
        }),
        h("div", { className: "bo-actions", style: { borderTop: "none", paddingTop: 0 } },
          h("button", { className: "bo-btn2 bo-btn", onClick: apply }, "应用 JSON 到表单"),
          h("button", { className: "bo-btn2 bo-btn", onClick: () => { try { setText(JSON.stringify(JSON.parse(text), null, 2)); setNote("已格式化"); } catch (e) { setNote("JSON 解析失败：" + String((e && e.message) || e)); } } }, "格式化"),
        ),
        h("div", { className: "bo-hint" }, note || "整份 config（含未在上面表单出现的键）；改成合法 JSON 后点应用，再点保存才会写盘。"),
      );
    }
    function DiagnosePane() {
      const [health, setHealth] = useState(null);
      const [deps, setDeps] = useState(null);
      const [run, setRun] = useState(null);
      const [busy, setBusy] = useState(false);
      const load = useCallback(() => {
        setBusy(true);
        Promise.all([
          api("GET", "/health").catch((e) => ({ error: String((e && e.message) || e) })),
          api("GET", "/deps").catch((e) => ({ error: String((e && e.message) || e) })),
          api("GET", "/runlog?n=20").catch((e) => ({ error: String((e && e.message) || e) })),
        ]).then(([h, d, r]) => { setHealth(h); setDeps(d); setRun(r); }).finally(() => setBusy(false));
      }, []);
      useEffect(() => { load(); }, [load]);
      const dsum = deps && deps.deps ? deps.deps : deps;
      const items = dsum && Array.isArray(dsum.items) ? dsum.items : [];
      return h("div", { "data-bo-diag": "" },
        h(Card, { title: "插件状态", desc: "GET /health —— 只报不碰，不读凭证不联网" },
          health && !health.error ? h("div", { "data-bo-diag-health": "" },
            h(Metric, { label: "ops", value: health.ops == null ? "?" : String(health.ops) }),
            h(Metric, { label: "运行时长", value: health.uptimeSec == null ? "?" : Math.round(health.uptimeSec) + " 秒" }),
            h(Metric, { label: "工作区", value: health.workspace || "（不限）" }),
          ) : h("div", { className: "bo-err" }, health ? ("health 取不到：" + health.error) : "读取中…"),
        ),
        h(Card, { title: "依赖体检", desc: "GET /deps —— python / yt-dlp / ffmpeg / ffprobe / 数据目录（10 分钟缓存）" },
          dsum && !dsum.error ? h("div", { "data-bo-diag-deps": "" },
            h("div", { className: "bo-note" }, (dsum.status === "ok" ? "✓ " : "✗ ") + (dsum.text || "")),
            items.map((it, i) => h(Row, { key: it.name || i, label: it.name || ("项 " + (i + 1)), hint: it.fix || "", children: h("span", { className: it.ok ? "bo-ok" : "bo-err" }, (it.ok ? "✓ " : "✗ ") + (it.detail || "")) })),
          ) : h("div", { className: "bo-err" }, deps ? ("deps 取不到：" + deps.error) : "读取中…"),
        ),
        h(Card, { title: "最近运行", desc: "GET /runlog —— 上一轮刷站跑到哪一步" },
          run && !run.error ? h("div", { "data-bo-diag-run": "" },
            h("div", { className: "bo-note" }, "阶段：" + (run.stage || "?") + " · 来源：" + (run.source || "?")),
            h("pre", { className: "bo-pre", style: { whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto" } }, (run.lines || []).join(String.fromCharCode(10)) || "（还没有运行记录）"),
          ) : h("div", { className: "bo-err" }, run ? ("runlog 取不到：" + run.error) : "读取中…"),
        ),
        h("div", { className: "bo-actions", style: { borderTop: "none", paddingTop: 0 } },
          h("button", { className: "bo-btn", disabled: busy, onClick: load }, busy ? "读取中…" : "重新读取"),
        ),
      );
    }
    function BiliOneSection() {
      const [cfg, setCfg] = useState(null);
      const [defaults, setDefaults] = useState({});
      const [status, setStatus] = useState(null);
      const [inst, setInst] = useState(null); // null | "busy" | {venv,deps,selfCheck,python,hint}
      const [msg, setMsg] = useState("");
      const [err, setErr] = useState("");
      const [busy, setBusy] = useState("");
      const [qr, setQr] = useState(null);
      const [cookie, setCookie] = useState({ sessdata: "", bili_jct: "", buvid3: "", dedeuserid: "" });
      const [direction, setDirection] = useState("");
      const [tab, setTab] = useState("daily");
      const [avatar, setAvatar] = useState(null); // 桌宠头像（矩阵 :231）：预设/上传/待看角标
      const [autoOn, setAutoOn] = useState(true);
      const [wsList, setWsList] = useState([]); // 工作区下拉（GET /workspaces，scroll client.js:369 懒加载姿势）
      useEffect(() => {
        let alive = true;
        try { api("GET", "/workspaces").then((r) => { if (alive && r && r.ok) setWsList((r.workspaces || []).filter(Boolean)); }).catch(() => {}); } catch {}
        return () => { alive = false; };
      }, []);
      const savedRef = useRef(""); // whale savedJson 语义：上次保存的快照，对比出「有未保存的修改」
      const pollTimer = useRef(null);
      // 轮询计数（scroll :560-583 语义）：2.5s×90 ≈ 3.75 分钟还没结果就停，别无限转
      const pollCount = useRef(0);

      const load = useCallback(async () => {
        try {
          const c = await api("GET", "/config");
          setCfg(c.config || {});
          savedRef.current = JSON.stringify(c.config || {});
          setDefaults(c.defaults || {});
          setAutoOn((c.config || {}).enabled !== false);
          setErr("");
        } catch (e) {
          setErr(String(e.message || e));
        }
        try {
          setStatus(await api("GET", "/status"));
        } catch {
          // 状态拿不到不影响改设置
        }
      }, []);

      useEffect(() => {
        load();
      }, [load]);
      const loadAvatar = useCallback(async () => {
        try { setAvatar(await api("GET", "/avatar/info")); } catch { /* 头像拿不到不影响设置页 */ }
      }, []);
      useEffect(() => { loadAvatar(); }, [loadAvatar]);

      const startPoll = useCallback(
        (key) => {
          pollCount.current = 0;
          if (pollTimer.current) clearInterval(pollTimer.current);
          pollTimer.current = setInterval(async () => {
            pollCount.current += 1;
            if (pollCount.current > 90) {
              clearInterval(pollTimer.current);
              pollTimer.current = null;
              setBusy("");
              setErr("等太久了（超过 3 分半）——先停了。重新点「出二维码」再扫。");
              return;
            }
            try {
              const r = await api("POST", "/login/poll", { key });
              if (r.state === "confirm") {
                // 手机已扫码、还没点确认：不中断轮询，提示主人去手机上按
                setMsg("手机已扫码——请在手机上点「确认登录」");
                return;
              }
              if (r.state === "ok") {
                clearInterval(pollTimer.current);
                pollTimer.current = null;
                setQr(null);
                setMsg(`登录成功：${r.name || ""}（mid ${r.mid || ""}）`);
                load();
              } else if (r.state === "expired") {
                clearInterval(pollTimer.current);
                pollTimer.current = null;
                setErr("二维码过期了，重新点「出二维码」");
              }
            } catch (e) {
              setErr(String(e.message || e));
            }
          }, 2500);
        },
        [load],
      );

      useEffect(
        () => () => {
          if (pollTimer.current) clearInterval(pollTimer.current);
        },
        [],
      );

      const save = async () => {
        setBusy("save");
        setErr("");
        setMsg("");
        try {
          const r = await api("POST", "/config", { config: cfg });
          setCfg(r.config || cfg);
          savedRef.current = JSON.stringify(r.config || cfg);
          setMsg(r.persistedTo === "settings" ? "已保存（写进宿主设置）" : "已保存（写进 config.json，重启也不丢）");
        } catch (e) {
          setErr(String(e.message || e));
        } finally {
          setBusy("");
        }
      };

      const doLogin = async () => {
        setBusy("login");
        setErr("");
        setMsg("");
        try {
          const r = await api("POST", "/login/start", {});
          setQr(r);
          if (r.key) startPoll(r.key);
        } catch (e) {
          setErr(String(e.message || e));
        } finally {
          setBusy("");
        }
      };

      const doCookie = async () => {
        setBusy("cookie");
        setErr("");
        setMsg("");
        try {
          const r = await api("POST", "/cookie", cookie);
          setMsg(r.ok ? `凭证已存${r.self ? `：${r.self.name}` : ""}` : `存了，但没验证通过：${r.detail || ""}`);
          setCookie({ sessdata: "", bili_jct: "", buvid3: "", dedeuserid: "" });
          load();
        } catch (e) {
          setErr(String(e.message || e));
        } finally {
          setBusy("");
        }
      };

      // 「安装环境」：调 bili_setup。新装机缺这一步，65 个 op 全废（execute 里 mcpReady 前置）。
      // venv/deps/selfCheck 三态只在 setup 的返回里有，/status 没有这些字段。
      const doSetup = async () => {
        setBusy("setup");
        setErr("");
        setMsg("");
        setInst("busy");
        try {
          const r = await api("POST", "/op", { op: "bili_setup" });
          if (r && r.ok === false) {
            setInst(null);
            setErr(`安装失败：${r.error || r.why || ""}`);
            return;
          }
          const d = (r && (r.result || r.data)) || r || {};
          setInst({ venv: d.venv, deps: d.deps, selfCheck: d.selfCheck, python: d.python, hint: d.hint });
          setMsg(d.selfCheck === "ok" ? "环境就绪，去账号页扫码登录。" : "装完了但自检没过，看下面那行。");
          load();
        } catch (e) {
          setInst(null);
          setErr(String(e.message || e));
        } finally {
          setBusy("");
        }
      };

      const doRun = async () => {
        setBusy("run");
        setErr("");
        setMsg("");
        try {
          const r = await api("POST", "/run", { direction });
          setMsg(r.ok ? `已派出去了：childId ${r.childId || "?"}。它看完会把报告送回会话。` : `没派出去：${r.error || r.why || ""}`);
          load();
        } catch (e) {
          setErr(String(e.message || e));
        } finally {
          setBusy("");
        }
      };

      if (!cfg) {
        return h(
          "div",
          { className: "bo" },
                    h("p", { className: "bo-intro" }, err || "读配置中…"),
          err ? h("div", { className: "bo-err" }, err, " ", h("button", { className: "bo-btn2 bo-btn", onClick: load }, "重试")) : null,
        );
      }

      const st = status || {};
      const traffic = st.traffic || {};
      const windows = Array.isArray(cfg.windows) && cfg.windows.length ? cfg.windows : DEFAULT_WINDOWS;

      const fieldControl = (f) => {
        const value = getPath(cfg, f.path);
        const def = getPath(defaults, f.path);
        if (f.kind === "switch")
          return h(Switch, {
            on: Boolean(value),
            onChange: (v) => {
              setCfg((c) => setPath(c, f.path, v));
              if (f.path[0] === "enabled") setAutoOn(v);
            },
          });
        if (f.kind === "number")
          return h("input", {
            className: "bo-input bo-num",
            type: "number",
            value: Number.isFinite(value) ? value : "",
            onChange: (e) => {
              const raw = e.target.value;
              setCfg((c) => setPath(c, f.path, raw === "" ? 0 : Number(raw)));
            },
          });
        if (f.kind === "list")
          return h("input", {
            className: "bo-input bo-wide",
            type: "text",
            value: Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value),
            placeholder: def == null ? "" : `默认：${Array.isArray(def) ? def.join(", ") : def}`,
            onChange: (e) =>
              setCfg((c) =>
                setPath(
                  c,
                  f.path,
                  String(e.target.value)
                    .split(/[,，\s]+/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                ),
              ),
          });
        if (f.kind === "select") {
          const opts = (f.options || []).slice();
          if (value != null && String(value) !== "" && !opts.includes(String(value))) opts.push(String(value));
          if (!opts.length) opts.push("");
          return h(
            "select",
            {
              className: "bo-input bo-wide",
              value: value == null ? opts[0] : String(value),
              onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
              "aria-label": f.label,
              disabled: !!f.readOnly,
            },
            opts.map((o) => h("option", { key: o, value: o }, o || "（空）")),
          );
        }
        if (f.kind === "textarea")
          return h("textarea", {
            className: "bo-input bo-wide",
            rows: f.rows || 4,
            value: value == null ? "" : String(value),
            placeholder: def == null ? "" : `默认：${def}`,
            spellCheck: false,
            onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
          });
        if (f.kind === "password")
          return h("input", {
            className: "bo-input bo-wide",
            type: "password",
            autoComplete: "off",
            value: value == null ? "" : String(value),
            placeholder: def == null ? "" : `默认：${def === "" ? "（空）" : def}`,
            onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
          });
        return h("input", {
          className: "bo-input bo-wide",
          type: "text",
          value: value == null ? "" : String(value),
          placeholder: def == null ? "" : `默认：${def}`,
          onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
        });
      };

      const badges = [
        h("span", { key: "l", className: "bo-badge", "data-good": st.loggedIn ? "" : undefined, "data-warn": st.loggedIn ? undefined : "" }, st.loggedIn ? "已登录" : "未登录"),
        h("span", { key: "t", className: "bo-badge" }, `今天 ${st.today || "-"}：已刷 ${st.count ?? 0}/${st.perDay ?? "-"} 轮`),
        h("span", { key: "s", className: "bo-badge", "data-good": st.tickAlive ? "" : undefined }, `调度${st.tickAlive ? "在跑" : "没跑"}`),
        h("span", { key: "w", className: "bo-badge" }, `写闸门 日${traffic.writeDay ?? 0}/${traffic.writeDayMax ?? "-"} 时${traffic.writeHour ?? 0}/${traffic.writeHourMax ?? "-"}`),
        traffic.coolingFor > 0 ? h("span", { key: "p", className: "bo-badge", "data-warn": "" }, `⚠️ 冷却中 剩 ${traffic.coolingFor} 秒`) : null,
        st.lastRunAt ? h("span", { key: "r", className: "bo-badge" }, `上次 ${new Date(st.lastRunAt).toLocaleString("zh-CN", { hour12: false })}`) : null,
      ].filter(Boolean);

      return h(
        "div",
        { className: "bo" },
        h("div", { style: { display: "flex", alignItems: "center", gap: 10 } },
          avatar ? h("span", { className: "bo-pet", title: avatar.presetLabel || "" },
            h("img", { src: "/api/bili-one/avatar?v=" + encodeURIComponent((avatar.preset || "") + "-" + (avatar.uploadAt || 0)), alt: avatar.presetLabel || "桌宠" }),
            avatar.badge > 0 ? h("span", { className: "bo-pet-badge" }, avatar.badge >= 99 ? "99+" : String(avatar.badge)) : null,
          ) : null,
          h("h3", { className: "bo-title" }, "刷B站 · 一条鱼"),
        ),
        h(
          "p",
          { className: "bo-intro" },
          "扫一次码，剩下的事（挑片、读字幕、看画面、写手账、偶尔发一条）都自己来。",
          "这台机器上原来有三个刷 B站 的插件，这里是它们合起来的那一个 —— 别的入口别再开，会重复操作。",
        ),
        h("div", { className: "bo-badges" }, badges),
        traffic.coolingFor > 0 ? h("div", { className: "bo-err" }, `冷却中（${traffic.coolingFor} 秒后恢复）`) : traffic.manual ? h("div", { className: "bo-err" }, "手动停写") : null,

        h("div", { className: "bo-tabs", role: "tablist" },
          [["daily", "日常"], ["account", "账号"], ["run", "运行"], ["diag", "诊断"]].map(([v, label]) =>
            h("button", { key: v, className: "bo-tab", "aria-selected": tab === v ? "true" : "false", onClick: () => setTab(v) }, label))),
          tab === "diag" ? h(DiagnosePane) : null,

        /* ── 日常（谷时段+分组只在 daily tab 渲染） ── */
        tab === "daily" && h("div", { style: { marginTop: 6 } },
          h("div", { className: "bo-group" }, "谷时段（可增删 · 可单独关闭）"),
          h(WindowsEditor, { list: windows, onChange: (next) => setCfg((c) => Object.assign({}, c, { windows: next })) }),
        ),
        h("div", { className: "bo-group", style: { marginTop: 8 } }, "桌宠头像（预设 / 上传 / 待看角标）"),
        h("div", { className: "bo-rows" },
          h("div", { className: "bo-note" }, avatar ? `当前：${avatar.presetLabel || avatar.preset}${avatar.hasCustom ? "（自定义）" : ""}${avatar.badge > 0 ? ` · 待看角标 ${avatar.badge >= 99 ? "99+" : avatar.badge}` : ""}` : "读取中…"),
          h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 6 } },
            (avatar && avatar.presets ? avatar.presets : []).map((p) => h("button", { key: p.name, className: "bo-btn2 bo-btn", "aria-pressed": avatar && avatar.preset === p.name ? "true" : "false", style: avatar && avatar.preset === p.name ? { outline: "1px solid var(--bo-accent)" } : undefined, onClick: () => api("POST", "/avatar/preset", { name: p.name }).then((r) => { setAvatar(r); setMsg("头像换成：" + (r.presetLabel || p.name)); }).catch((er) => setErr(String(er.message || er))) }, p.label || p.name)),
          ),
          h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 6 } },
            h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", "aria-label": "上传自定义头像", onChange: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; if (f.size > 3 * 1024 * 1024) { setErr("图太大了（上限 3 MB）"); return; } const fr = new FileReader(); fr.onload = () => { api("POST", "/avatar", { dataUrl: String(fr.result || "") }).then((r) => { setAvatar(r); setMsg("自定义头像已保存"); }).catch((er) => setErr(String(er.message || er))); }; fr.readAsDataURL(f); e.target.value = ""; } }),
            h("button", { className: "bo-btn2 bo-btn", onClick: () => api("POST", "/avatar/reset").then((r) => { setAvatar(r); setMsg("头像已重置为默认"); }).catch((er) => setErr(String(er.message || er))) }, "重置头像"),
          ),
          h("div", { className: "bo-note", style: { marginTop: 4 } }, "5 个内置预设 + 可上传 png/jpeg/webp（≤3 MB，存到数据目录 avatar-custom.png）；角标是待看清单里没看的条数，99 封顶显示 99+。"),
        ),
        GROUPS.map((g) =>
          h(
            "div",
            { key: g, hidden: tab !== "daily" },
            h("div", { className: "bo-group", style: { marginTop: 8 } }, g),
            h(
              "div",
              { className: "bo-rows" },
              FIELDS.filter((f) => f.group === g).map((f) => {
                const v = getPath(cfg || {}, f.path);
                return h(Row, { key: f.path.join("."), label: f.label, hint: f.hint, children: fieldControl({ ...f, value: v }) });
              }),
            ),
          ),
        ),
        tab === "daily"
          ? h("div", { style: { marginTop: 14 } },
              h("div", { className: "bo-group" }, "调试：整份设置（JSON）"),
              h(JsonEditor, { cfg, onApply: (next) => setCfg((c) => Object.assign({}, c, next)) }))
          : null,
        h(
          "div",
          { className: "bo-actions", hidden: tab !== "daily" },
          h("button", { className: "bo-btn", disabled: busy === "save", onClick: save, title: cfg && savedRef.current && JSON.stringify(cfg) !== savedRef.current ? "有未保存的修改" : "没有改动" }, busy === "save" ? "保存中…" : "保存"),
          h("button", { className: "bo-btn2 bo-btn", disabled: busy !== "", onClick: load }, "刷新"),
          h("button", { className: "bo-btn2 bo-btn", onClick: () => { api("POST", "/open", { what: "out" }).then((r) => setMsg("已打开报告目录：" + (r.opened || ""))).catch((e) => setMsg("打开失败：" + (e && e.message ? e.message : e))) }, title: "在文件管理器中打开每轮报告目录" }, "打开报告目录"),
          h("button", { className: "bo-btn2 bo-btn", onClick: () => { api("POST", "/open", { what: "data" }).then((r) => setMsg("已打开数据目录：" + (r.opened || ""))).catch((e) => setMsg("打开失败：" + (e && e.message ? e.message : e))) }, title: "在文件管理器中打开数据目录" }, "打开数据目录"),
          h("button", { className: "bo-btn2 bo-btn", onClick: () => { api("POST", "/ffmpeg/install").then((r) => setMsg(r && r.running ? ("ffmpeg 安装中：" + (r.phase || "")) : (r && r.done ? ("ffmpeg 装好了：" + r.done.ffmpeg) : (r && r.error ? ("ffmpeg 安装失败：" + r.error) : "已提交")))).catch((e) => setMsg("安装失败：" + (e && e.message ? e.message : e))) }, title: "缺 ffmpeg 时一键下载官方静态构建到 ~/.dsh/tools/ffmpeg/bin" }, "安装 ffmpeg"),
        ),

        /* ── 账号 ── */
        tab === "account"
          ? h(
              "div",
              null,
              h(
                "div",
                { className: "bo-actions", style: { borderTop: "none", paddingTop: 0, marginTop: 6 } },
                h("button", { className: "bo-btn", disabled: busy === "login", onClick: doLogin }, busy === "login" ? "出码中…" : "扫码登录"),
              ),
              qr
                ? h(
                    "div",
                    { className: "bo-qr" },
                    qr.image ? h("img", { src: qr.image, alt: "扫码登录" }) : null,
                    h("div", { className: "bo-hint" }, "手机 B站 → 我的 → 扫一扫。约 180 秒有效，手机上确认时选「记住我」。", qr.url ? h("div", { style: { marginTop: 6, wordBreak: "break-all" } }, qr.url) : null),
                  )
                : null,
              h("div", { className: "bo-group" }, "或者直接贴 cookie"),
              h(
                "div",
                { className: "bo-rows" },
                [
                  ["sessdata", "SESSDATA", "最长那串（200 字上下）"],
                  ["bili_jct", "bili_jct", "32 位十六进制，CSRF 用"],
                  ["buvid3", "buvid3", "设备指纹，可空"],
                  ["dedeuserid", "DedeUserID", "自己的 mid，可空"],
                ].map(([k, label, hint]) =>
                  h(Row, {
                    key: k,
                    label,
                    hint,
                    children: h("input", {
                      className: "bo-input bo-wide",
                      type: "password",
                      value: cookie[k],
                      onChange: (e) => setCookie((c) => ({ ...c, [k]: e.target.value })),
                    }),
                  }),
                ),
              ),
              h(
                "div",
                { className: "bo-actions" },
                h("button", { className: "bo-btn2 bo-btn", disabled: busy !== "" || !cookie.sessdata, onClick: doCookie }, busy === "cookie" ? "验证中…" : "存这条 cookie"),
              ),
            )
          : null,

        /* ── 运行 ── */
        tab === "run"
          ? h(
              "div",
              null,
              h(Row, {
                label: "这一轮往哪刷",
                hint: "留空=让子代理自己挑；点名某个主题就往那边刷",
                children: h("input", { className: "bo-input bo-wide", type: "text", value: direction, placeholder: "例如：DSH 插件 / 鬼畜 / 猫咪", onChange: (e) => setDirection(e.target.value) }),
              }),
              h("div", { className: "bo-field" },
                h("label", { className: "bo-label" }, "「看过的视频」限定工作区"),
                h("input", { className: "bo-input bo-wide", type: "text", list: "bo-ws-list", value: (cfg && cfg.workspace) || "", placeholder: "留空=所有会话都显示；填工作区路径（如 E:/Workarea/labs）=只在该工作区的会话显示",
                  onChange: (e) => { try { api("POST", "/config", { config: Object.assign({}, cfg, { workspace: e.target.value }) }).then(() => { if (CTX && CTX.layout && CTX.layout.refresh) try { CTX.layout.refresh(); } catch {} }); } catch {} } })),
                h("datalist", { id: "bo-ws-list" },
                  wsList.filter(Boolean).map((w) => h("option", { key: w.id || w.path, value: w.path }, w.title || w.path))),
              h(
                "div",
                { className: "bo-actions" },
                h("button", { className: "bo-btn bo-btn2", disabled: busy === "setup", onClick: doSetup }, busy === "setup" ? "安装中…" : "安装环境"),
                h("button", { className: "bo-btn", disabled: busy === "run", onClick: doRun }, busy === "run" ? "派出中…" : "派一轮"),
              ),
              inst && inst !== "busy"
                ? h("div", { className: inst.selfCheck === "ok" ? "bo-ok" : "bo-err", style: { marginTop: 8, fontSize: 12 } },
                    `venv: ${inst.venv || "?"} · deps: ${inst.deps || "?"} · 自检: ${inst.selfCheck || "?"}`)
                : null,
              h("div", { className: "bo-hint", style: { marginTop: 10 } }, "装完先点「扫码登录」（账号页），再回来「派一轮」：搜到 → 读字幕 → 抽一张分镜 → 写手账，四段都通了才算真能用。"),
              h(AsrConfig),
              st.lastTopBvid ? h("div", { className: "bo-hint" }, `上一个看完的：${st.lastTopBvid}`) : null,
            )
          : null,

        msg ? h("div", { className: "bo-ok" }, msg) : null,
        err ? h("div", { className: "bo-err" }, err) : null,
      );
    }

    /* ── session-scope 判定（吸收自 bili-scroll client.js:1075-1165）：
       view 是 list 槽，壳子对每个注册项都画 tab，没有按会话隐藏的开关
       ⇒ 往 conversation.input.left（每个会话都渲染）塞隐藏探针拿 sessionId，
       问宿主 GET /session-scope，是 ⇒ 注册 tab，不是 ⇒ 立刻撤销。
       宁可晚一帧出现，也别让 tab 在别的会话上闪。 */
    const scopeCache = new Map();
    const SCOPE_TTL = 20000;
    const scopeSubs = new Set();
    let viewOff = null;
    let lastInScope = false;
    const bumpScope = () => { scopeSubs.forEach((f) => { try { f(); } catch {} }); };
    const dropView = () => {
      if (!viewOff) return;
      try { viewOff(); } catch {}
      viewOff = null;
    };
    const ensureView = () => {
      if (viewOff) return;
      try {
        // label 用字符串字面量（scroll :1100 原文同款）：view 槽 register 传函数形态
        // 曾疑似被宿主拒掉（异常被下一行吞掉，tab 永不出现）——2026-12-04 实测定位。
        viewOff = CTX.slots.register({ name: "conversation.view", id: "bili-one-watched", order: 40, label: "刷过的视频", scope: "session" }, () => h(WatchTab));
      } catch (e) { console.error("[bili-one] view register 失败:", e && e.message); viewOff = null; }
    };

    function ScopeProbe({ sessionId }) {
      const [nonce, setNonce] = useState(0);
      useEffect(() => {
        const fn = () => setNonce((n) => n + 1);
        scopeSubs.add(fn);
        return () => scopeSubs.delete(fn);
      }, []);
      useEffect(() => {
        const t = setInterval(() => bumpScope(), 15000);
        if (t.unref) t.unref();
        return () => clearInterval(t);
      }, []);
      useEffect(() => {
        ensureView(); // 挂载即注册：先给 tab，判定不属于本插件再撤
        const sid = String(sessionId || "");
        // 拿不到 sessionId（槽位没给/老宿主）：退回老行为——照常显示，别把 tab 弄没了
        if (!sid) { lastInScope = true; ensureView(); return undefined; }
        const hit = scopeCache.get(sid);
        if (hit && Date.now() - hit.at < SCOPE_TTL) {
          if (hit.v) { lastInScope = true; ensureView(); } else dropView();
          return undefined;
        }
        // 没缓存/过期：保持注册直接问（tab 先在着，判定不属于才撤）
        let alive = true;
        api("GET", "/session-scope?session=" + encodeURIComponent(sid))
          .then((r) => {
            if (!alive) return;
            // 老宿主没有这个接口 ⇒ 退回老行为，别静默把 tab 藏掉
            if (!r || r.ok !== true) { lastInScope = true; scopeCache.set(sid, { v: true, at: Date.now() }); ensureView(); return; }
            const inScope = Boolean(r.match);
            lastInScope = inScope;
            scopeCache.set(sid, { v: inScope, at: Date.now() });
            if (inScope) ensureView(); else dropView();
          })
          .catch(() => { if (alive) { lastInScope = true; scopeCache.set(sid, { v: true, at: Date.now() }); ensureView(); } });
        return () => { alive = false; };
      }, [sessionId, nonce]);
      // 探针被卸载（切到没有会话的首页/别的面板）⇒ 把 tab 收起来
      useEffect(() => () => { dropView(); }, []);
      return h("span", { "data-bo-probe": "", style: { display: "none" } });
    }

    /* ── 「刷过的视频」历史栏目（吸收自 bili-scroll conversation.view，v0.2.2 找回） ──
       v0.3.0：样式 token 换成实证存在的变量（旧版用了不存在的 --dsw-alias-border /
       --dsw-alias-text —— 正是 scroll 2026-10-21 记过的翻车案例）。 */
    /* 卡墙：按天分组（YYYY-MM-DD 前缀，取不到归「更早」），组间新→旧；纯函数，与 lib/cardwall.mjs 同逻辑 */
    function boGroupByDay(items) {
      const map = new Map();
      for (const it of Array.isArray(items) ? items : []) {
        const raw = (it && (it.watched_at || it.watchedAt || it.seen || it.date || it.view_at)) || "";
        const m = String(raw).match(/(\d{4})-(\d{2})-(\d{2})/);
        const d = m ? m[1] + "-" + m[2] + "-" + m[3] : "";
        if (!map.has(d)) map.set(d, []);
        map.get(d).push(it);
      }
      return [...map.entries()].sort((a, b) => a[0] === "" ? 1 : b[0] === "" ? -1 : b[0].localeCompare(a[0])).map(([day, list]) => ({ day, items: list }));
    }

    function WatchTab() {
      /* v0.4.3 照 bili-scroll WatchTab 重写（client.js:205-247 + :960-995）：
         裸文本行 → 封面卡片网格 + chips 筛选 + 游标分页 + sessionStorage 状态 + 滚动恢复。
         值域适配：scroll 的 chips 是决策值（picked/skipped/commented）；bili-one 数据源
         是 B 站观看历史（lib/history.mjs:116 badge=tag_name 自由文本）→ chips 动态收集。 */
      const WT_KEY = "bo-watched-tab";
      const PS = 30;
      const [rows, setRows] = useState(null);
      const [err, setErr] = useState("");
      const [badge, setBadge] = useState("");
      const [cursor, setCursor] = useState(null);
      const [nonce, setNonce] = useState(0);
      const wrapRef = useRef(null);

      const readState = () => {
        try { return JSON.parse(sessionStorage.getItem(WT_KEY)) || {}; } catch { return {}; }
      };
      const writeState = (patch) => {
        try { sessionStorage.setItem(WT_KEY, JSON.stringify(Object.assign(readState(), patch))); } catch {}
      };

      /* mediaGen 令牌（吸收自 dsh-bilibili-radio client.js:622/654）：每次 load 递增 gen，
         响应回来时 gen 对不上就早退——连点「下一页」/翻页中途点刷新，旧响应晚到不会把新页盖掉。 */
      const loadGen = useRef(0);
      const load = (page) => {
        const gen = ++loadGen.current;
        const st = readState();
        const q = page && page.max ? "&max=" + encodeURIComponent(page.max) + "&viewAt=" + encodeURIComponent(page.viewAt || "") : "";
        api("GET", "/history?ps=" + PS + q)
          .then((d) => {
            if (gen !== loadGen.current) return;
            if (!d) return;
            setErr("");
            setRows((d.list) || []);
            setCursor(d.cursor || null);
          })
          .catch((e) => { if (gen !== loadGen.current) return; setErr(String(e && e.message ? e.message : e)); });
      };
      useEffect(() => {
        let alive = true;
        load(null);
        return () => { alive = false; };
      }, [nonce]);
      // 滚动恢复（scroll :230-233 姿势：卸载存 scrollY，挂载 250ms 后恢复）
      useEffect(() => () => {
        const el = wrapRef.current;
        if (el) writeState({ scrollY: el.scrollTop });
      }, []);
      useEffect(() => {
        const st = readState();
        if (st.badge) setBadge(st.badge);
        if (st.scrollY) setTimeout(() => { const el = wrapRef.current; if (el) el.scrollTop = st.scrollY; }, 250);
      }, []);

      const badges = [];
      rows && rows.forEach((it) => {
        const b = String(it.badge || "").trim();
        if (b && badges.indexOf(b) < 0) badges.push(b);
      });
      const shown = rows && rows.filter((it) => !badge || String(it.badge || "").trim() === badge);
      const pickBadge = (b) => { setBadge(badge === b ? "" : b); writeState({ badge: badge === b ? "" : b }); };
      const goPage = (dir) => {
        if (!cursor || !cursor.max) return;
        load(cursor); // 只拉下一页，不碰 nonce（nonce 变化会让 useEffect 回首页，把翻页结果盖掉）
      };

      const chip = (label, val) =>
        h("button", {
          className: "bo-wt-chip" + (badge === val ? " is-on" : ""),
          "aria-selected": badge === val ? "true" : "false",
          onClick: () => pickBadge(val),
        }, label);
      const card = (it, i) => {
        const href = it.uri || (it.bvid ? "https://www.bilibili.com/video/" + it.bvid : "");
        const cover = it.pic ? "/api/bili-one/cover?u=" + encodeURIComponent(it.pic) : (it.bvid ? "/api/bili-one/cover?bv=" + it.bvid : ""); /* pic 优先: history 自带封面走代理补 Referer, view API 拒匿名不再踩 (2026-12-05 碎图根因) */
        const meta = [String(it.badge || ""), String(it.author || ""), String(it.duration || ""), it.seen ? "看于 " + it.seen : ""].filter(Boolean).join(" · ");
        return h("a", { key: it.bvid || "idx-" + i, className: "bo-wt-card", href: href, target: "_blank", rel: "noreferrer" },
          cover ? h("img", { className: "bo-wt-cover", src: cover, alt: "", loading: "lazy" }) : h("div", { className: "bo-wt-cover bo-wt-cover-ph", "aria-hidden": "true" }),
          h("div", { className: "bo-wt-t" }, it.title || "(无标题)"),
          meta ? h("div", { className: "bo-wt-meta" }, meta) : null,
        );
      };

      if (err)
        return h("div", { className: "bo-wt-note" }, "历史读取：", err, " ",
          h("button", { className: "bo-btn2 bo-btn", style: { height: 26 }, onClick: () => setNonce((n) => n + 1) }, "重试"));
      if (rows === null) return h("div", { className: "bo-wt-note" }, "加载中…");
      if (!rows.length) return h("div", { className: "bo-wt-note" }, "这一类还没有记录 —— 跑一轮之后就有了");
      return h("div", { className: "bo-wt-wrap", ref: wrapRef },
        badges.length ? h("div", { className: "bo-wt-chips", role: "tablist" }, chip("全部", ""), badges.slice(0, 6).map((b) => chip(b, b))) : null,
        ...boGroupByDay(shown).map((g) => h("div", { key: g.day || "earlier", className: "bo-wt-day" },
          h("div", { className: "bo-wt-dayh" }, (g.day || "更早") + " · " + g.items.length + " 条"),
          h("div", { className: "bo-wt-grid" }, g.items.map(card)))),
        h("div", { className: "bo-wt-pager" },
          h("button", { className: "bo-btn2 bo-btn", disabled: !cursor || !cursor.max, onClick: () => goPage(1) }, "下一页"),
          h("button", { className: "bo-btn2 bo-btn", style: { marginLeft: 8 }, onClick: () => setNonce((n) => n + 1) }, "刷新"),
        ),
      );
    }

    /* ── v0.4.0 三区（2026-12-03）：侧栏整页面板 / 左下角账号区 chip / 上方栏 chip ──
     * 姿势来源（生态实证）：dsh-bili-pond（panellist+main 成对、宿主机制注释原文）、
     * dsh-bilibili-radio（footer.action + layout.selectPanel 直达面板）、
     * dsh-agent-teams（session.header.actions + inject 返回 cleanup）。
     * 三处都只是入口+微缩状态，内容收敛在 main 面板——不糊标题栏、不糊 overlay。 */
    let CTX = null;

    function boOpenPanel() {
      // 2026-12-08：原来 catch {} 把 selectPanel 的「main key 未注册」吞了，面板点了没反应、控制台一个字都没有。
      // 现在至少把它吐到控制台，不再静默。
      try {
        if (!CTX || !CTX.layout || typeof CTX.layout.selectPanel !== "function") {
          console.warn("[bili-one] layout.selectPanel 不可用", { hasCTX: !!CTX, hasLayout: !!(CTX && CTX.layout) });
          return;
        }
        CTX.layout.selectPanel("bili-one");
      } catch (e) {
        console.error("[bili-one] selectPanel('bili-one') 抛错（多半是 main key 没注册成功）:", (e && e.message) || e);
      }
    }

    function useBiliStatus() {
      const [st, setSt] = useState(null);
      const [err, setErr] = useState("");
      const [nonce, setNonce] = useState(0);
      useEffect(() => {
        let alive = true;
        let timer = null;
        async function tick() {
          try {
            const d = await api("GET", "/status");
            if (alive) {
              setSt(d);
              setErr("");
            }
          } catch (e) {
            if (alive) setErr(String((e && e.message) || e));
          }
          if (alive) timer = setTimeout(tick, 60000);
        }
        tick();
        return () => {
          alive = false;
          if (timer) clearTimeout(timer);
        };
      }, [nonce]);
      return { st, err, refresh: () => setNonce((n) => n + 1) };
    }

    function boDot(st) {
      if (!st) return { c: "var(--dsw-alias-label-tertiary)", t: "…" };
      if (!st.enabled) return { c: "#e2b93b", t: "已停用" };
      if (st.credIncomplete) return { c: "#d1242f", t: "凭证不完整 · 请重新扫码" }; // R-05 B2
      if (!st.loggedIn) return { c: "var(--dsw-alias-label-tertiary)", t: "未登录" };
      return { c: "#3fae6a", t: "运行中" };
    }

    // 对照 dsh-bilibili-radio（client.js:2837 panellist 图标 (owner)=>MiniGlyph({size:owner?.size||16})）：
    // 尺寸随宿主 owner.size 走，宽高写进 svg 属性而非 CSS（宿主可传非 16 尺寸）。
    function BiliIcon(props) {
      const size = (props && props.size) || 16;
      return h(
        "svg",
        { className: "bo-icon", "aria-hidden": "true", viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
        h("rect", { x: 2, y: 5, width: 20, height: 14, rx: 3 }),
        h("path", { d: "M7 9.5l3 2.5-3 2.5" }),
        h("path", { d: "M12.5 9.5l3 2.5-3 2.5" }),
      );
    }

        const PANEL_TABS = [
      { key: "home", label: "今日" },
      { key: "history", label: "历史" },
      { key: "fav", label: "收藏" },
      { key: "inbox", label: "消息" },
      { key: "settings", label: "设置" },
    ];

    function HomePane({ st, openDetail }) { // r12: 蓝图13 §二 唯一新建页，纵向三段
      const [interest, setInterest] = useState(""); // T5: 兴趣过滤，空=全部
      // T5：兴趣词来自 GET /config 的 cfg.interests（设置页配）。自己拉一次，不走 prop ——
      // Panel 层不持 cfg（只有 status），设置页才拉 /config；这页一天挂一次，多一个请求可接受。
      const [interests, setInterests] = useState([]);
      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const c = await api("GET", "/config");
            if (!alive) return;
            setInterests(Array.isArray(c && c.config && c.config.interests) ? c.config.interests : []);
          } catch { if (alive) setInterests([]); }
        })();
        return () => { alive = false; };
      }, []);
      const [next, setNext] = useState(null);
      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const r = await api("POST", "/op", { op: "bili_recommend", page: 1, count: 20 });
            if (!alive) return;
            const list = Array.isArray(r) ? r : (r.videos || []); // contract 11: {success,count,videos}
            setNext({ list: list.slice(0, 3) });
          } catch (e) { if (alive) setNext({ err: String((e && e.message) || e) }); }
        })();
        return () => { alive = false; };
      }, []);
      const note = (t) => h("div", { "data-bo-note": "" }, t);
      const ran = st ? (st.count ?? 0) : 0;
      const last = st && st.lastRunAt ? new Date(st.lastRunAt).toLocaleString("zh-CN", { hour12: false }) : "还没跑过";
      const card = (v, i) => h("div", { key: (v.bvid || "") + i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => v.bvid && openDetail(v, recsShown) }, // T4：把整页列表一起交给队列条，否则详情屏只有单条、上下条是死的（card DOM same as FeedPane）
        v.bvid ? h("img", { "data-bo-cover": "", src: v.pic || (API + "/cover?bv=" + v.bvid), loading: "lazy", alt: "",
            onError: (e) => { const im = e.currentTarget; if (im.dataset.fb) return; im.dataset.fb = "1"; im.src = API + "/cover?bv=" + v.bvid } }) : null, // 直链优先（pic 补 https:），代理兜底防死循环（2026-12-10 封面全灰根因②）
        h("div", { "data-bo-item-body": "" },
          h("div", { "data-bo-item-t": "" }, v.title || "no title"),
          h("div", { "data-bo-item-n": "" }, v.author || "")));
      const recs = (next && next.list) || [];
      const recsShown = recs; // T5 改造后兴趣交给 FeedPane 去 B 站搜，这里不再在 3 条推荐里筛（旧逻辑残留会把推荐区筛空）
      return h(React.Fragment, null,
        // T5：兴趣 chips —— 「全部」+ interests 每一项；不配兴趣时不渲染这行，不留空壳
        Array.isArray(interests) && interests.length ? h("div", { "data-bo-interests": "", role: "tablist" },
          [""].concat(interests).map((w) => h("button", {
            key: w || "__all__", "data-bo-interest": "", "aria-selected": interest === w ? "true" : "false",
            onClick: () => setInterest(w),
          }, w || "全部"))) : null,
        ran > 0 ? note(`今天刷了 ${ran} 条 · 上次 ${last}`) : null, // T5: 空态收敛，主提示交给 FeedPane
        next && next.err ? note("读取失败：" + next.err) : null,
        recsShown.length ? [
          h("div", { key: "l", "data-bo-list": "" }, recsShown.map(card)),
        ] : null, // T5: 推荐空态由下方 FeedPane 的分类条+空态表达，不在这里复读
        h(FeedPane, { openDetail, interest }));
    }
    // T2 2026-12-08：B 站样式分页条（自创：21 材料无现成分页组件，pagination/pager 零命中）
    // 形态：1 2 3 4 5 …（… 可点输入跳页）；当前页实心蓝小钮；API 不返回 total，右端省略号=跳页入口
    function Pager({ page, onPage }) {
      const win = [];
      for (let p = Math.max(1, page - 2); p <= page + 2; p++) win.push(p);
      const cells = [];
      if (page > 3) { cells.push(1); cells.push("gap"); }
      cells.push(...win);
      cells.push("gap");
      return h("div", { "data-bo-pager": "" },
        page > 1 ? h("button", { "data-bo-pg": "", onClick: () => onPage(page - 1) }, "上一页") : null,
        cells.map((c, i) => c === "gap"
          ? h("span", { key: "g" + i, "data-bo-pg-gap": "", title: "跳页", onClick: () => { const p = Number(window.prompt("跳到第几页？", String(page + 3))); if (p >= 1) onPage(p); } }, "…")
          : h("button", { key: c, "data-bo-pg": "", "data-cur": c === page ? "" : undefined, onClick: () => onPage(c) }, String(c))),
        h("button", { "data-bo-pg": "", onClick: () => onPage(page + 1) }, "下一页"));
    }
    function FeedPane({ openDetail, interest }) { // T5: interest 来自 HomePane 的兴趣 chips，空=不过滤
      const SECS = [["recommend", "\u63a8\u8350"], ["hot", "\u70ed\u95e8"], ["rank", "\u6392\u884c"], ["weekly", "\u6bcf\u5468"], ["buzzwords", "\u70ed\u641c\u8bcd"]];
      const [sec, setSec] = useState("recommend");
      const [page, setPage] = useState(1); // T2: 分页 state
      const [st, setSt] = useState(null);
      useEffect(() => {
        let alive = true;
        setSt({ loading: true }); // switch clears previous list (r7 s5)
        (async () => {
          try {
            const body = sec === "buzzwords" ? { op: "bili_buzzwords" } : { op: "bili_" + sec, page, count: 20 };
            const r = await api("POST", "/op", body);
            if (!alive) return;
            if (!r || r.ok === false) { setSt({ err: (r && (r.error || r.why)) || "load failed" }); return; }
            if (sec === "buzzwords") {
              const words = (r.buzzwords || []).map((w) => (typeof w === "string" ? w : w)).filter(Boolean);
              setSt({ words });
            } else {
              const list = Array.isArray(r) ? r : (r.videos || []); // weekly is a top-level array (r7 s1)
              setSt({ list });
            }
          } catch (e) { if (alive) setSt({ err: String((e && e.message) || e) }); }
        })();
        return () => { alive = false; };
      }, [sec, page]);
      const note = (t) => h("div", { "data-bo-note": "" }, t);
      const secBar = h("div", { "data-bo-tabs": "", role: "tablist" },
        SECS.map(([k, label]) => h("button", { key: k, "data-bo-tab": "", "aria-selected": k === sec ? "true" : "false", onClick: () => { setSec(k); setPage(1); } }, label)));
      // T5：兴趣轴 —— 选中 chip 时去 B 站搜（不是拿推荐流筛：20 条推荐里命中「单机游戏」的常常是 0，等于没做）
      const [srch, setSrch] = useState(null);
      useEffect(() => {
        if (!interest) { setSrch(null); return; }
        let alive = true;
        setSrch({ loading: true });
        (async () => {
          try {
            const r = await api("POST", "/op", { op: "bili_search", keyword: interest, num: 30 });
            if (!alive) return;
            if (!r || r.ok === false) { setSrch({ err: (r && (r.error || r.why)) || "load failed" }); return; }
            setSrch({ list: (r.videos || r.list || []).filter(Boolean) });
          } catch (e) { if (alive) setSrch({ err: String((e && e.message) || e) }); }
        })();
        return () => { alive = false; };
      }, [interest]);
      if (interest) {
        if (!srch || srch.loading) return note("\u6309\u300c" + interest + "\u300d\u641c\u4e2d\u2026");
        if (srch.err) return note("\u8bfb\u53d6\u5931\u8d25\uff1a" + srch.err);
        if (!srch.list.length) return note("\u300c" + interest + "\u300d\u641c\u4e0d\u5230\u4e1c\u897f");
        return h("div", { "data-bo-list": "" },
          srch.list.map((v, i) => h("div", { key: (v.bvid || "") + i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => v.bvid && openDetail(v, srch.list) },
            v.bvid ? h("img", { "data-bo-cover": "", src: v.pic || (API + "/cover?bv=" + v.bvid), loading: "lazy", alt: "",
            onError: (e) => { const im = e.currentTarget; if (im.dataset.fb) return; im.dataset.fb = "1"; im.src = API + "/cover?bv=" + v.bvid } }) : null, // 直链优先（pic 补 https:），代理兜底防死循环（2026-12-10 封面全灰根因②）
            h("div", { "data-bo-item-body": "" },
              h("div", { "data-bo-item-t": "" }, v.title || "no title"),
              h("div", { "data-bo-item-n": "" },
                [v.author, v.play != null ? "播放 " + nfmt(v.play) : "", v.duration ? fmtSec(v.duration) : ""].filter(Boolean).join(" \u00b7 "))))));
      }
      if (st && st.err) return h(React.Fragment, null, secBar, note("\u8bfb\u53d6\u5931\u8d25\uff1a" + st.err));
      if (st && st.loading) return h(React.Fragment, null, secBar, note("\u8bfb\u53d6\u4e2d\u2026"));
      if (st && st.words) return h(React.Fragment, null, secBar, h("div", { "data-bo-list": "" },
        st.words.map((w, i) => {
          const word = typeof w === "string" ? w : (w.word || "");
          const heat = typeof w === "string" ? "" : (w.heat ? "\u70ed\u5ea6 " + w.heat : "");
          return h("div", { key: i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => window.open("https://search.bilibili.com/all?keyword=" + encodeURIComponent(word), "_blank") },
            h("div", { "data-bo-item-body": "" },
              h("div", { "data-bo-item-t": "" }, word),
              heat ? h("div", { "data-bo-item-n": "" }, heat) : null));
        })));
      const list = (st && st.list) || [];
      if (!list.length) return h(React.Fragment, null, secBar, note("\u8fd9\u4e00\u7c7b\u8fd8\u6ca1\u6709\u5185\u5bb9"));
      return h(React.Fragment, null,
      h("div", { "data-bo-list": "" },
        list.map((v, i) => h("div", { key: (v.bvid || "") + i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => v.bvid && openDetail(v, list.filter(Boolean).map((it) => ({ bvid: it.bvid, title: it.title, cover: API + "/cover?bv=" + it.bvid }))) },
          v.bvid ? h("img", { "data-bo-cover": "", src: v.pic || (API + "/cover?bv=" + v.bvid), loading: "lazy", alt: "",
            onError: (e) => { const im = e.currentTarget; if (im.dataset.fb) return; im.dataset.fb = "1"; im.src = API + "/cover?bv=" + v.bvid } }) : null, // 直链优先（pic 补 https:），代理兜底防死循环（2026-12-10 封面全灰根因②）
          h("div", { "data-bo-item-body": "" },
            h("div", { "data-bo-item-t": "" }, v.title || "no title"),
            h("div", { "data-bo-item-n": "" },
              [v.author, v.play != null ? "播放 " + nfmt(v.play) : "", v.duration ? fmtSec(v.duration) : "", v.badge || ""].filter(Boolean).join(" \u00b7 "))))),
      ),
      h(Pager, { page, onPage: (p) => setPage(p) }));
    }

    function fmtSec(sec) {
      const n = Number(sec);
      if (!isFinite(n) || n < 0) return "--:--";
      const m = Math.floor(n / 60), r = Math.floor(n % 60);
      return m + ":" + String(r).padStart(2, "0");
    }
    function nfmt(n) {
      const v = Number(n) || 0;
      return v >= 10000 ? (v / 10000).toFixed(1) + "\u4e07" : String(v);
    }

    function CommentRow({ c }) {
      const name = c.user || "";
      return h("div", { "data-bo-cmt": "" },
        h("div", { "data-bo-ph": "" }, (name[0] || "?").toUpperCase()),
        h("div", null,
          h("div", { "data-bo-meta": "" }, name, h("span", null, c.like ? nfmt(c.like) : null)),
          h("div", { "data-bo-item-t": "" }, c.content || ""),
        ),
      );
    }

    function DetailPane({ v, onBack, queue, qIndex, onNav, onMode, playMode }) {
      // R-17 D：反馈（吸收自 dsh-bili-jar/lib/feedback.mjs）—— 赞/踩计入熟人名单，无感 14 天内不再推
      const [fb, setFb] = useState("");
      const sendFb = useCallback(async (action) => {
        try {
          const r = await api("POST", "/op", { op: "bili_feedback", bvid: v.bvid, action });
          if (r && r.ok) setFb(action === "none" ? "已撤销" : action === "like" ? "已赞" : action === "dislike" ? "已踩" : "已标无感");
          else setFb((r && (r.error || r.why)) || "没成功");
        } catch (e) { setFb(String((e && e.message) || e)); }
      }, [v.bvid]);
      const [cmts, setCmts] = useState(null);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState(null);
      const [sub, setSub] = useState(null); // r13: {text,language,segments}|{message}|{err} - no ok/data wrapper
      const [subOpen, setSubOpen] = useState(false);
      const [asr, setAsr] = useState(null); // T6: {loading}|{segs}|{msg}|{err}
      const [frames, setFrames] = useState({}); // T6: at -> {loading}|{text}|{err}
      const loadAsr = async () => {
        setAsr({ loading: true });
        try {
          const r = await api("POST", "/op", { op: "bili_asr", bvid: v.bvid });
          if (r && Array.isArray(r.segments) && r.segments.length) setAsr({ segs: r.segments });
          else if (r && r.hint) setAsr({ msg: r.hint });
          else if (r && r.error) setAsr({ err: String(r.error) });
          else setAsr({ msg: "没有返回可用转写" });
        } catch (e) { setAsr({ err: String((e && e.message) || e) }); }
      };
      const grabFrame = async (at) => {
        setFrames((m) => ({ ...m, [at]: { loading: true } }));
        try {
          const r = await api("POST", "/op", { op: "bili_ocr", bvid: v.bvid, at: at });
          const fr = r && Array.isArray(r.frames) && r.frames.length ? r.frames[0] : null;
          const t = fr ? (fr.text || "(这一帧没有可读文字)") : (r && r.error ? String(r.error) : "(空响应)");
          setFrames((m) => ({ ...m, [at]: (r && r.error) ? { err: String(r.error) } : { text: t } }));
        } catch (e) { setFrames((m) => ({ ...m, [at]: { err: String((e && e.message) || e) } })); }
      };
      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const r = await api("POST", "/op", { op: "bili_subtitle", bvid: v.bvid });
            if (alive) setSub(r || { err: "empty response" });
          } catch (e) { if (alive) setSub({ err: String((e && e.message) || e) }); }
        })();
        return () => { alive = false; };
      }, [v.bvid]);
      const load = async () => {
        setBusy(true); setErr(null);
        try {
          const r = await api("POST", "/op", { op: "bili_comments", bvid: v.bvid, num: 30 });
          if (r && r.error) setErr(String(r.error));
          setCmts((r && Array.isArray(r.comments)) ? r.comments : []);
        } catch (e) { setErr(String(e && e.message || e)); } finally { setBusy(false); }
      };
      useEffect(() => { load(); }, [v.bvid]);
      const cover = v.bvid ? API + "/cover?bv=" + v.bvid : "";
      const stats = [
        v.play != null ? "\u64ad\u653e " + nfmt(v.play) : null,
        v.like != null ? "\u70b9\u8d5e " + nfmt(v.like) : null,
        v.danmaku != null ? "\u5f39\u5e55 " + nfmt(v.danmaku) : null,
        v.reply != null ? "\u8bc4\u8bba " + nfmt(v.reply) : null,
      ].filter(Boolean);
      return h("div", { "data-bo-detail": "" },
        h("button", { "data-bo-chip": "", onClick: onBack }, "\u2190 \u8fd4\u56de"),
        v.bvid ? h("div", { "data-bo-player": "", style: cover ? { backgroundImage: "url(" + cover + ")", backgroundSize: "cover", backgroundPosition: "center" } : null },
          h("iframe", {
            src: "https://player.bilibili.com/player.html?bvid=" + encodeURIComponent((queue && queue[qIndex] && queue[qIndex].bvid) || v.bvid) + "&autoplay=0&high_quality=1&danmaku=1",
            scrolling: "no", frameborder: "0", allowfullscreen: "true", allow: "autoplay; fullscreen",
            "data-bo-player-frame": "",
          })) : null,
        h("div", { "data-bo-item-t": "", style: { marginTop: 8 } }, v.title || "no title"),
        h("div", { "data-bo-meta": "" }, v.author || "", stats.map((s, i) => h("span", { key: i }, s))),
        h("div", { "data-bo-item-n": "" }, v.desc || ""),
        sub && typeof sub.text === "string" && sub.text.trim() ? h(React.Fragment, null,
        h("div", { "data-bo-sub-tools": "" },
          h("button", { "data-bo-chip": "", onClick: () => (asr && asr.segs ? setAsr(null) : loadAsr()) }, asr && asr.loading ? "转写中…" : asr && asr.segs ? "收起逐句" : "逐句看画面"),
          asr && asr.err ? h("div", { "data-bo-note": "" }, "转写失败：" + asr.err) : null,
          asr && asr.msg ? h("div", { "data-bo-note": "" }, asr.msg) : null,
          asr && asr.segs ? h("div", { "data-bo-sub-timeline": "" }, asr.segs.slice(0, 80).map((seg, i) => h("div", { key: i, "data-bo-sub-row": "" },
            h("span", { "data-bo-sub-t": "" }, fmtSec(seg.start != null ? seg.start : seg.begin)),
            h("span", { "data-bo-sub-text": "" }, seg.text || seg.content || ""), 
            h("button", { "data-bo-frame-btn": "", onClick: () => grabFrame(seg.start != null ? seg.start : seg.begin) }, "画面"),
            frames[seg.start != null ? seg.start : seg.begin] ? (frames[seg.start != null ? seg.start : seg.begin].loading ? h("span", { "data-bo-note": "" }, "抽帧中…") : frames[seg.start != null ? seg.start : seg.begin].err ? h("span", { "data-bo-note": "" }, frames[seg.start != null ? seg.start : seg.begin].err) : h("span", { "data-bo-frame-text": "" }, frames[seg.start != null ? seg.start : seg.begin].text)) : null
          ))) : null
        ),
        h(LogFold, { label: "\u5b57\u5e55", desc: (sub.language || "") + " \u00b7 " + (sub.segments || 0) + " \u6bb5", text: sub.text, open: subOpen, onToggle: () => setSubOpen(!subOpen) })) :
        sub && sub.message ? h("div", { "data-bo-sub-tools": "" },
          h("div", { "data-bo-note": "" }, "\u8fd9\u4e2a\u89c6\u9891\u6ca1\u6709\u5b57\u5e55"),
          h("button", { "data-bo-chip": "", onClick: () => (asr && asr.segs ? setAsr(null) : loadAsr()) }, asr && asr.loading ? "\u8f6c\u5199\u4e2d\u2026" : asr && asr.segs ? "\u6536\u8d77\u9010\u53e5" : "\u9010\u53e5\u770b\u753b\u9762"),
          asr && asr.err ? h("div", { "data-bo-note": "" }, "\u8f6c\u5199\u5931\u8d25\uff1a" + asr.err) : null,
          asr && asr.msg ? h("div", { "data-bo-note": "" }, asr.msg) : null,
          asr && asr.segs ? h("div", { "data-bo-sub-timeline": "" }, asr.segs.slice(0, 80).map((seg, i) => h("div", { key: i, "data-bo-sub-row": "" },
            h("span", { "data-bo-sub-t": "" }, fmtSec(seg.start != null ? seg.start : seg.begin)),
            h("span", { "data-bo-sub-text": "" }, seg.text || seg.content || ""),
            h("button", { "data-bo-frame-btn": "", onClick: () => grabFrame(seg.start != null ? seg.start : seg.begin) }, "\u753b\u9762"),
            frames[seg.start != null ? seg.start : seg.begin] ? (frames[seg.start != null ? seg.start : seg.begin].loading ? h("span", { "data-bo-note": "" }, "\u62bd\u5e27\u4e2d\u2026") : frames[seg.start != null ? seg.start : seg.begin].err ? h("span", { "data-bo-note": "" }, frames[seg.start != null ? seg.start : seg.begin].err) : h("span", { "data-bo-frame-text": "" }, frames[seg.start != null ? seg.start : seg.begin].text)) : null
          ))) : null
        ) :
        sub && sub.err ? h("div", { "data-bo-note": "" }, "\u5b57\u5e55\u8bfb\u53d6\u5931\u8d25") : null,
        h("button", { "data-bo-panel-refresh": "", onClick: () => v.bvid && window.open("https://www.bilibili.com/video/" + v.bvid, "_blank") }, "\u5728 B \u7ad9\u6253\u5f00"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => v.bvid && window.__boFloatPlay && window.__boFloatPlay(v.bvid) }, "悬浮播放"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("like") }, "👍 赞"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("dislike") }, "👎 踩"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("skip") }, "😐 无感"),
        fb ? h("span", { "data-bo-fb": "" }, fb) : null,
        h("div", { "data-bo-qbar": "" },
          h("button", { "data-bo-qbtn": "", disabled: !queue || !queue.length, onClick: () => onNav && onNav(-1) }, "‹ 上一条"),
          h("span", { "data-bo-qpos": "" }, queue && queue.length ? ((qIndex || 0) + 1) + " / " + queue.length : "— / —"),
          h("button", { "data-bo-qbtn": "", disabled: !queue || !queue.length, onClick: () => onNav && onNav(1) }, "下一条 ›"),
          h("button", { "data-bo-qbtn": "", title: "播放模式", onClick: () => onMode && onMode() }, playMode === "one" ? "单集循环" : playMode === "list" ? "列表循环" : playMode === "shuffle" ? "随机" : "顺序"),
        ),
        h("div", { "data-bo-note": "" }, busy ? "\u8bc4\u8bba\u52a0\u8f7d\u4e2d\u2026" : err ? ("\u8bc4\u8bba\u5931\u8d25\uff1a" + err) : null),
        cmts && cmts.length ? h("div", null, cmts.map((c, i) => h(CommentRow, { key: c.rpid || i, c }))) : null,
        cmts && !cmts.length && !busy ? h("div", { "data-bo-empty": "" }, "\u8fd8\u6ca1\u6709\u8bc4\u8bba") : null,
      );
    }

    function HistoryPane({ openDetail }) {
      const [st, setSt] = useState(null); // {loading}|{err}|{list,cursor,done,appending}
      const [tick, setTick] = useState(0); // T4: 手动重试计数
      const [badge, setBadge] = useState("");
      const load = async (cursor, prev) => {
        setSt(cursor ? { ...(prev || {}), appending: true } : { loading: true });
        try {
          const qs = new URLSearchParams({ ps: "30", direction: "forward" });
          if (cursor && cursor.max) { qs.set("max", String(cursor.max)); if (cursor.view_at) qs.set("viewAt", String(cursor.view_at)); }
          const r = await api("GET", "/history?" + qs.toString());
          if (!r || r.ok === false) throw new Error((r && (r.error || r.why)) || "load failed");
          const list = Array.isArray(r.list) ? r.list : [];
          const merged = cursor ? ((prev && prev.list) || []).concat(list) : list;
          setSt({ list: merged, cursor: r.cursor || null, done: !r.cursor || list.length === 0 });
        } catch (e) { setSt({ err: String((e && e.message) || e) }); }
      };
      useEffect(() => { (async () => { await load(null); })(); return () => {}; }, [tick]);
      const note = (t) => h("div", { "data-bo-note": "" }, t);
      if (st && st.err) return h(React.Fragment, null, note("\u8bfb\u53d6\u5931\u8d25\uff1a" + st.err), h("button", { "data-bo-pg": "", style: { marginLeft: 10 }, onClick: () => setTick((x) => x + 1) }, "重试"));
      if (st && st.loading) return note("\u8bfb\u53d6\u4e2d\u2026");
      const list = (st && st.list) || [];
      const badges = [];
      for (const x of list) if (x.badge && badges.indexOf(x.badge) < 0) badges.push(x.badge);
      const shown = badge ? list.filter((x) => x.badge === badge) : list;
      return h("div", null,
        badges.length > 1 ? h("div", { "data-bo-chips": "" },
          h("button", { key: "all", "data-bo-chip": "", "data-active": badge === "" ? "" : undefined, onClick: () => setBadge("") }, "\u5168\u90e8"),
          badges.map((b) => h("button", { key: b, "data-bo-chip": "", "data-active": badge === b ? "" : undefined, onClick: () => setBadge(b) }, b)),
        ) : null,
        list.length === 0 ? note("\u8fd8\u6ca1\u5237\u8fc7 \u2014\u2014 \u53bb\u300c\u52a8\u6001\u300d\u91cc\u70b9\u4e00\u4e2a\u770b\u770b") : h("div", { "data-bo-list": "" },
          shown.map((x, i) => h("div", {
              key: (x.bvid || "") + ":" + (x.watched_at || "") + ":" + i,
              "data-bo-item": "", "data-bo-clickable": "", 
              onClick: () => x.bvid && openDetail(x, shown.filter(Boolean).map((it) => ({ bvid: it.bvid, title: it.title, cover: API + "/cover?bv=" + it.bvid }))),
            },
            x.bvid ? h("img", { "data-bo-cover": "", src: x.pic || (API + "/cover?bv=" + x.bvid), loading: "lazy", alt: "",
            onError: (e) => { const im = e.currentTarget; if (im.dataset.fb) return; im.dataset.fb = "1"; im.src = API + "/cover?bv=" + x.bvid } }) : null, // 直链优先（pic 补 https:），代理兜底防死循环（2026-12-10 封面全灰根因②）
            h("div", { "data-bo-item-body": "" },
              h("div", { "data-bo-item-t": "" }, x.title),
              h("div", { "data-bo-item-n": "" }, (x.up || "\u672a\u77e5UP") + " \u00b7 " + (x.watched_at || "") + (x.duration_text ? " \u00b7 " + x.duration_text : "")),
              x.progress_text ? h("div", { "data-bo-item-why": "" }, x.progress_text) : null,
            ),
          )),
        ),
        st && st.cursor && !st.done ? h("button", { "data-bo-panel-refresh": "", onClick: () => load(st.cursor, st) }, st.appending ? "\u52a0\u8f7d\u4e2d\u2026" : "\u52a0\u8f7d\u66f4\u591a") : null,
        st && st.done && list.length > 0 ? note("\u6ca1\u6709\u66f4\u591a\u4e86") : null,
      );
    }
    function fmtTs(s) {
      if (!s) return "";
      const d = new Date(s * 1000);
      const now = new Date();
      const pad = (n) => (n < 10 ? "0" + n : "" + n);
      const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      const yest = new Date(now.getTime() - 86400000);
      const isYest = d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate();
      if (sameDay) return "\u4eca\u5929 " + hm;
      if (isYest) return "\u6628\u5929 " + hm;
      return pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    function InboxPane() {
      const [fid, setFid] = useState(0);
      const [conv, setConv] = useState(null);
      const [me, setMe] = useState(0);
      const [items, setItems] = useState([]);
      const [msgs, setMsgs] = useState([]);
      const [loaded, setLoaded] = useState(false);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState("");

      const loadConvs = async () => {
        setBusy(true); setErr("");
        try {
          const r = await api("POST", "/op", { op: "bili_dms" });
          if (r && r.ok) { setMe(r.me || 0); setItems(r.items || []); setLoaded(true); }
          else setErr((r && (r.error || r.why)) || "读取失败");
        } catch (e) { setErr(String(e && e.message || e)); }
        setBusy(false);
      };
      const loadLog = async (uid) => {
        setBusy(true); setErr("");
        try {
          const r = await api("POST", "/op", { op: "bili_dmlog", uid: uid });
          if (r && r.ok) { setMsgs((r.items || []).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0))); setLoaded(true); }
          else setErr((r && (r.error || r.why)) || "读取失败");
        } catch (e) { setErr(String(e && e.message || e)); }
        setBusy(false);
      };
      useEffect(() => { if (fid === 0 && !loaded && !busy) loadConvs(); }, [fid]);
      if (fid !== 0 && !conv) return null;

      if (fid === 0) {
        return h("div", null,
          loaded && !err && !items.length ? h("div", { "data-bo-empty": "" }, "\u6ca1\u6709\u79c1\u4fe1\u4f1a\u8bdd") : null,
          err ? h("div", { "data-bo-note": "" }, err + " \u2014\u2014 ", h("button", { "data-bo-chip": "", onClick: () => { setLoaded(false); loadConvs(); } }, "\u91cd\u8bd5")) : null,
          busy && !loaded ? h("div", { "data-bo-empty": "" }, "\u52a0\u8f7d\u4e2d\u2026") : null,
          h("div", { "data-bo-convs": "" },
            items.map((x, i) => h("div", { key: (x.talker_uid || "u") + ":" + i, "data-bo-conv": "", onClick: () => { const uid = x.talker_uid; setConv({ uid: uid, nick: x.nick || String(uid) }); setFid(uid); setMsgs([]); setLoaded(false); loadLog(uid); } },
              h("div", { "data-bo-conv-avatar": "" }, (x.nick || "U").slice(0, 1)), // T6: 圆头像（首字符）
              h("div", { "data-bo-item-body": "", style: { flex: "1", minWidth: "0" } },
                h("div", { "data-bo-item-t": "" }, x.nick || String(x.talker_uid || "")),
                h("div", { "data-bo-item-n": "" }, (x.is_card ? "[\u5361\u7247\u6d88\u606f]" : (x.last_text || "")).slice(0, 60))),
              h("div", { style: { display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 } },
                (x.unread || 0) > 0 ? h("span", { "data-bo-badge": "" }, String(x.unread)) : null,
                h("span", { "data-bo-item-n": "" }, fmtTs(x.ts)))))));
      }
      return h("div", null,
        h("div", { style: { display: "flex", alignItems: "center", gap: "8px", margin: "2px 0 8px" } },
          h("button", { "data-bo-chip": "", onClick: () => { setFid(0); setLoaded(false); } }, "\u2190 \u8fd4\u56de"),
          h("span", { "data-bo-item-t": "" }, conv.nick)),
        err ? h("div", { "data-bo-note": "" }, err) : null,
        busy ? h("div", { "data-bo-empty": "" }, "\u52a0\u8f7d\u4e2d\u2026") : null,
        h("div", { "data-bo-msgflow": "" },
          msgs.map((m, i) => h("div", { key: (m.key || String(i)) + ":" + i, "data-bo-msg": "", ...(m.from_uid === me ? { "data-bo-msg-me": "" } : {}) },
            m.is_card ? "[\u5361\u7247\u6d88\u606f]" : (m.text || "")))),
        msgs.length ? null : (!busy && !err && loaded ? h("div", { "data-bo-empty": "" }, "\u8fd9\u4e2a\u4f1a\u8bdd\u8fd8\u6ca1\u6709\u6d88\u606f") : null));
    }

    function FavPane({ openDetail }) {
      const [fid, setFid] = useState(0);
      const [lists, setLists] = useState(null);
      const [medias, setMedias] = useState(null);
      const [page, setPage] = useState(1);
      const [hasMore, setHasMore] = useState(false);
      const [kw, setKw] = useState(null);
      const [kwInput, setKwInput] = useState("");
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState(null);
      const load = async (fidArg, pageArg, kwArg) => {
        setBusy(true); setErr(null);
        try {
          const body = fidArg ? { op: "bili_favcontent", mediaId: fidArg, page: pageArg || 1 } : { op: "bili_favlists" };
          if (fidArg && kwArg) body.keyword = kwArg;
          const r = await api("POST", "/op", body);
          if (!r) { setErr("请求失败"); return; }

          if (fidArg) {
            setMedias((prev) => (pageArg && pageArg > 1 ? prev || [] : []).concat(r.medias || []));
            setHasMore(!!r.has_more);
          } else { setLists(r.lists || []); setHasMore(false); }
        } catch (e) { setErr("\u7f51\u7edc\u9519\u8bef\uff1a" + ((e && e.message) || String(e))); }
        finally { setBusy(false); }
      };
      useEffect(() => { if (!fid) load(0, 1, null); }, [fid]);
      if (err) return h("div", { "data-bo-note": "" }, err, h("button", { "data-bo-chip": "", style: { marginLeft: 8 }, onClick: () => { setErr(null); load(fid, page, kw); } }, "重试"));
      if (!fid) {
        if (!lists) return h("div", { "data-bo-note": "" }, "\u52a0\u8f7d\u4e2d\u2026");
        if (!lists.length) return h("div", { "data-bo-note": "" }, "\u8fd8\u6ca1\u6709\u6536\u85cf\u5939");
        return h("div", { "data-bo-list": "" },
          lists.map((x, i) => h("div", { key: String(x.id) + ":" + i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => { setFid(x.id); setPage(1); setKw(null); setKwInput(""); load(x.id, 1, null); } },
            h("div", { "data-bo-item-body": "" },
              h("div", { "data-bo-item-t": "" }, x.title),
              h("div", { "data-bo-item-n": "" }, (x.media_count || 0) + " \u4e2a\u89c6\u9891")))));
      }
      return h("div", null,
        h("button", { "data-bo-chip": "", onClick: () => { setFid(0); setPage(1); setKw(null); setKwInput(""); } }, "\u2190 \u8fd4\u56de\u6536\u85cf\u5939"),
        h("input", { "data-bo-input": "", value: kwInput, placeholder: "\u641c\u7d22\u6536\u85cf\u5185\u5bb9\uff08\u56de\u8f66\u89e6\u53d1\uff09", onKeyDown: (e) => { if (e.key === "Enter") { const v = (e.target.value || "").trim(); setKwInput(v); setKw(v || null); setPage(1); load(fid, 1, v || null); } } }),
        medias && medias.length ? h("div", { "data-bo-list": "" },
          medias.map((x, i) => h("div", { key: (x.bvid || "x") + ":" + i, "data-bo-item": "", "data-bo-clickable": "", onClick: () => x.bvid && openDetail(x, medias.filter(Boolean).map((it) => ({ bvid: it.bvid, title: it.title, cover: API + "/cover?bv=" + it.bvid }))) },
            x.bvid ? h("img", { "data-bo-cover": "", src: x.pic || (API + "/cover?bv=" + x.bvid), loading: "lazy", alt: "",
            onError: (e) => { const im = e.currentTarget; if (im.dataset.fb) return; im.dataset.fb = "1"; im.src = API + "/cover?bv=" + x.bvid } }) : h("div", { "data-bo-item-ph": "" }),
            h("div", { "data-bo-item-body": "" },
              h("div", { "data-bo-item-t": "" }, x.title),
              h("div", { "data-bo-item-n": "" }, (x.author || "\u672a\u77e5UP") + (x.duration ? " \u00b7 " + x.duration : "")),
              h("div", { "data-bo-item-why": "" }, (x.play || 0) + " \u64ad\u653e \u00b7 " + (x.collect || 0) + " \u6536\u85cf"))))) : h("div", { "data-bo-note": "" }, "\u8fd9\u4e2a\u6536\u85cf\u5939\u8fd8\u6ca1\u6709\u5185\u5bb9"),
        hasMore ? h("button", { "data-bo-panel-refresh": "", disabled: busy, onClick: () => { const np = page + 1; setPage(np); load(fid, np, kw); } }, busy ? "\u52a0\u8f7d\u4e2d\u2026" : "\u52a0\u8f7d\u66f4\u591a") : null);
    }


    function BiliOnePanel() {
      const st = useBiliStatus();
      const stObj = st && typeof st === "object" ? st : {};
      const stat = stObj.st;
      const [tab, setTab] = React.useState("home");
      const [detail, setDetail] = React.useState(null);
      const [queue, setQueue] = useState([]); // R-15: playlist skeleton, data only (UI in R-16)
      const [qIndex, setQIndex] = useState(0);
      const [playMode, setPlayMode] = useState("seq"); // 'seq'|'one'|'list'
      // 2026-12-08 修：R-15 把 openDetail 从 Panel 内部挪走时只删了定义、没删调用，
      // 于是 BiliOnePanel 里 openDetail 是未声明标识符 → ReferenceError，
      // 整个 main slot 被 error boundary 替换成空的 data-slot-error。3100 实测日志：
      //   ReferenceError: openDetail is not defined at BiliOnePanel
      // 这里把定义补回 Panel 层（队列也只有在这一层才能和 setDetail 一起改）。
      const openDetail = useCallback((v, list) => {
        setDetail(v);
        const q = Array.isArray(list) ? list.filter(Boolean) : [];
        if (q.length) {
          const i = q.findIndex((x) => x && x.bvid === v.bvid);
          setQueue(q);
          setQIndex(i < 0 ? 0 : i);
        }
      }, []);

      // T4 队列条：吸收 dsh-bilibili-radio/client.js:1462-1464 的播放模式轮换 + :1449 的随机取一条
      const goNav = useCallback((step) => {
        setQIndex((cur) => {
          const n = queue.length;
          if (!n) return cur;
          const i = playMode === "shuffle" ? Math.floor(Math.random() * n) : (cur + step + n) % n;
          const nx = queue[i];
          if (nx) setDetail(nx);
          return i;
        });
      }, [queue, playMode]);
      const cycleMode = useCallback(() => {
        setPlayMode((m) => (m === "seq" ? "one" : m === "one" ? "list" : "shuffle"));
      }, []);
      return h(
        "div",
        { "data-bo-panel": "" },
        h(
          "div",
          { "data-bo-panel-head": "" },
          h(BiliIcon),
          h("span", { "data-bo-panel-title": "" }, "B站"),
          // 2026-12-07 修：boDot() 返回 {c,t} 对象，直接当 children 会触发 React #31
          // （Objects are not valid as a React child）→ 整个 main slot 崩成空白。
          // 3100 试验场实测抓到：slot entry crashed in 'main' … keys {c, t}。
          stat
            ? (d => h("span", { "data-bo-dot": "", style: { color: d.c } }, d.t))(boDot(stat))
            : null,
          h(
            "button",
            { "data-bo-panel-refresh": "", onClick: () => { try { stObj.refresh && stObj.refresh(); } catch {} } },
            "刷新",
          ),
        ),
        h(
          "div",
          { "data-bo-tabs": "", role: "tablist" },
          PANEL_TABS.map((t) =>
            h(
              "button",
              {
                key: t.key,
                "data-bo-tab": "",
                "data-active": tab === t.key ? "" : undefined,
                role: "tab",
                "aria-selected": tab === t.key ? "true" : "false",
                onClick: () => { setDetail(null); setTab(t.key); },
              },
              t.label,
            ),
          ),
        ),
        h(
          "div",
          { "data-bo-tab-body": "" },
          detail ? h(DetailPane, { v: detail, onBack: () => setDetail(null), queue, qIndex, playMode, onNav: goNav, onMode: cycleMode }) : null,
          !detail && tab === "home" ? h(HomePane, { st, openDetail: openDetail }) : null,
          !detail && tab === "history" ? h(HistoryPane, { openDetail: openDetail }) : null,
          !detail && tab === "fav" ? h(FavPane, { openDetail: openDetail }) : null,
          !detail && tab === "inbox" ? h(InboxPane) : null,
          !detail && tab === "settings" ? h(BiliOneSection) : null,
        ),
      );
    }


    function useBiliMe() {
      const [res, setRes] = useState(null);
      useEffect(() => {
        let alive = true;
        let timer = null;
        async function tick() {
          try {
            const d = await api("GET", "/me");
            if (alive) setRes(d);
          } catch {
            if (alive) setRes({ loggedIn: false, me: null });
          }
          if (alive) timer = setTimeout(tick, 300000);
        }
        tick();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, []);
      return res;
    }

    // 对照 dsh-bilibili-radio（client.js:2846 footer MiniPlayer wide 双形态）：
    // wide=宽栏全 chip；窄轨（!wide）只渲染 24px 头像+状态角标，防侧栏折叠溢出。
// ══ T3 悬浮播放窗（吸收自 dsh-bili-widget/lib/client.js 的 .dy-win / .dy-dragbar / .dy-resize）
// widget 1173 行是完整播放器（队列、自动连播、历史、迷你专注）；这里只搬「可拖可缩的浮窗壳」，
// 播放交给 B 站官方 iframe —— 不重写播放逻辑，也不抢主面板。
const BO_FLOAT_KEY = "bo-float"
function boFloatLoad() {
  try {
    const o = JSON.parse(localStorage.getItem(BO_FLOAT_KEY) || "{}")
    return {
      on: !!o.on,
      bvid: typeof o.bvid === "string" ? o.bvid : "",
      x: typeof o.x === "number" ? o.x : null,
      y: typeof o.y === "number" ? o.y : null,
      w: typeof o.w === "number" && o.w >= 320 ? o.w : 480,
      h: typeof o.h === "number" && o.h >= 200 ? o.h : 286,
    }
  } catch {
    return { on: false, bvid: "", x: null, y: null, w: 480, h: 286 }
  }
}
function BiliFloat() {
  const [st, setSt] = React.useState(boFloatLoad)
  const stRef = React.useRef(st)
  stRef.current = st
  const save = React.useCallback((patch) => {
    setSt((prev) => {
      const nx = Object.assign({}, prev, patch)
      try {
        localStorage.setItem(BO_FLOAT_KEY, JSON.stringify(nx))
      } catch {
        /* 隐私模式写不进去，忽略 */
      }
      return nx
    })
  }, [])
  React.useEffect(() => {
    window.__boFloatPlay = (bvid) => {
      if (!bvid) return
      const cur = stRef.current
      const vw = window.innerWidth || 1280
      const vh = window.innerHeight || 800
      save({
        on: true,
        bvid,
        x: cur.x == null ? Math.max(16, vw - (cur.w || 480) - 24) : cur.x,
        y: cur.y == null ? Math.max(60, vh - (cur.h || 286) - 24) : cur.y,
      })
    }
    return () => {
      try {
        delete window.__boFloatPlay
      } catch {
        window.__boFloatPlay = null
      }
    }
  }, [save])
  const dragRef = React.useRef(null)
  function onBarDown(e) {
    if (e.button !== 0) return
    e.preventDefault()
    const s = stRef.current
    dragRef.current = { mode: "move", sx: e.clientX, sy: e.clientY, ox: s.x ?? 40, oy: s.y ?? 40, ow: s.w, oh: s.h }
    if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId)
  }
  function onResizeDown(e) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const s = stRef.current
    dragRef.current = { mode: "resize", sx: e.clientX, sy: e.clientY, ox: s.x ?? 40, oy: s.y ?? 40, ow: s.w, oh: s.h }
    if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId)
  }
  function onMove(e) {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (d.mode === "move") {
      const vw = window.innerWidth || 1280
      const vh = window.innerHeight || 800
      const nx = Math.max(0, Math.min(vw - st.w - 8, d.ox + dx))
      const ny = Math.max(0, Math.min(vh - st.h - 8, d.oy + dy))
      setSt((prev) => Object.assign({}, prev, { x: nx, y: ny }))
    } else {
      const nw = Math.max(320, d.ow + dx)
      const nh = Math.max(200, d.oh + dy)
      setSt((prev) => Object.assign({}, prev, { w: nw, h: nh }))
    }
  }
  function onUp() {
    if (dragRef.current) save({})
    dragRef.current = null
  }
  if (!st.bvid) return null
  if (!st.on) return h("button", { "data-bo-fab": "", title: "继续看", onClick: () => save({ on: true }) }, "▷")
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  const x = st.x == null ? Math.max(16, vw - st.w - 24) : Math.max(0, Math.min(vw - st.w - 8, st.x))
  const y = st.y == null ? Math.max(60, vh - st.h - 24) : Math.max(0, Math.min(vh - st.h - 8, st.y))
  return h(
    "div",
    { "data-bo-win": "", style: { left: x + "px", top: y + "px", width: st.w + "px", height: st.h + "px" } },
    h(
      "div",
      { "data-bo-win-bar": "", onPointerDown: onBarDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp },
      h("span", { "data-bo-win-title": "" }, "悬浮播放"),
      h("button", { "data-bo-win-min": "", title: "收起到小圆点", onClick: () => save({ on: false }) }, "—"),
      h("button", { "data-bo-win-close": "", title: "关闭", onClick: () => save({ on: false, bvid: "" }) }, "×"),
    ),
    h(
      "div",
      { "data-bo-win-body": "" },
      h("iframe", {
        "data-bo-win-frame": "",
        src: "https://player.bilibili.com/player.html?bvid=" + encodeURIComponent(st.bvid) + "&autoplay=0&high_quality=1&danmaku=1",
        scrolling: "no",
        allowFullScreen: true,
        allow: "autoplay; fullscreen",
      }),
    ),
    h("div", { "data-bo-win-resize": "", onPointerDown: onResizeDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp }),
  )
}
    function BiliFooterChip(props) {
      const wide = !!(props && props.wide);
      const statusRes = useBiliStatus();
      const meRes = useBiliMe();
      // 对照 dsh-sidebar-account（client.js:233 loaded!==true 先不渲染，防宿主侧栏闪跳）
      const st = statusRes ? statusRes.st : null;
      const m = meRes && meRes.loggedIn ? meRes.me : null;
      // 路径重复裁决（主人 2026-12-04）：侧栏导航已有「刷B站」入口（panellist），
      // footer 账号卡在无账号数据时再退化出「● 刷B站 ●」按钮 = 同一入口出现两次。
      // 对齐 sidebar-account 纪律：账号数据断 = 整卡不渲染（st 运行状态去设置页看）。
      if (st === null || !m) return null;
      const dot = boDot(st);
      if (!wide) {
        const railTitle = (m ? (m.name || "B站账号") + " · " : "") + "打开刷B站面板";
        return h(
          "button",
          {
            className: "bo-rail",
            title: railTitle,
            "aria-label": m ? "B站账号 " + (m.name || "") : "刷B站",
            onClick: boOpenPanel,
            // 对齐 dsa-rail（sidebar-account :88-90）：32px 触达面 + radius-md + 透明底（hover 由 .bo-rail CSS 接管）
          style: { position: "relative", minWidth: "32px", height: "32px", padding: "0 6px", border: "none", borderRadius: "var(--dsw-radius-md, 8px)", background: "transparent", color: "var(--dsw-alias-label-secondary)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" },
          },
          m && m.face
            ? h("img", { className: "bo-rail-avatar", src: m.face, alt: "", style: { width: "24px", height: "24px", borderRadius: "50%", display: "block", objectFit: "cover", boxShadow: "0 1px 3px rgb(0 0 0 / 25%)" } })
            : h("span", { className: "bo-rail-avatar", style: { width: "24px", height: "24px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--dsw-alias-bg-layer-3, #e8e8ec)", color: "var(--dsw-alias-label-secondary)", fontSize: "12px", fontWeight: "600" } }, (m && m.name) || "B"),
          h("span", { className: "bo-rail-dot", style: { position: "absolute", right: "1px", bottom: "2px", width: "8px", height: "8px", borderRadius: "50%", background: dot.c, border: "1.5px solid var(--dsw-alias-bg-layer-1, #fff)" } }),
        );
      }
      // 对齐 dsa-card 结构：左信息组（头像+名+Lv）flex:1，右侧状态点（space-between 两端）——sidebar-account :276-292
      // m 必非 null（上方 null-guard 已拦截），「● 刷B站 ●」退化分支已随路径重复裁决删除。
      const mainKids = [
        m.face ? h("img", { className: "bo-avatar", src: m.face, alt: "", referrerPolicy: "no-referrer" }) : h("span", { className: "bo-avatar-ph" }, (m.name || "B").slice(0, 1)),
        h("span", { className: "bo-name" }, m.name || "mid " + (m.mid || "?")),
        m.level ? h("span", { className: "bo-lv" }, "Lv" + m.level) : null,
      ].filter(Boolean);
      const main = h("span", { className: "bo-main" }, mainKids);
      const dotEl = h("span", { className: "bo-dot", style: { background: dot.c, flex: "none" } });
      // v0.4.6 排布规整整改（主人 2026-12-04 点名）：对齐宿主侧栏标准卡片 dsa-card
      // （sidebar-account :276 dsa-wrap width:100% + :54-60 卡片逐属性 + :283-284 内联兜底教训）。
      return h(
        "div",
        { className: "bo-wrap", style: { width: "100%", display: "block" } },
        h(
          "button",
          {
            className: "bo-chip",
            title: (m ? (m.name || "B站账号") + " · " : "") + "打开刷B站面板",
            "aria-label": m ? "B站账号 " + (m.name || "") : "刷B站",
            onClick: boOpenPanel,
            // 内联兜底（:283-284 注释同款）：关键样式 class 失守时仍占满整行、与相邻卡片同密度。
            style: {
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              width: "100%",
              minWidth: "0",
              margin: "0 2px 6px",
              padding: "6px 8px",
              border: ".5px solid var(--dsw-alias-border-l1)",
              borderRadius: "var(--dsw-radius-md, 8px)",
              background: "var(--dsw-alias-bg-layer-1)",
              color: "var(--dsw-alias-label-primary)",
              fontSize: "12px",
              lineHeight: "16px",
              cursor: "pointer",
            },
          },
          main,
          dotEl,
        ),
      );
    }


    function apply(ctx) {
      CTX = ctx;
      // 六个注入点统一登记撤销函数（radio client.js:2846 注释同款语义：slots.inject 返回 dispose）
      const disposes = [];
      try {
        // 对照 dsh-bilibili-radio（client.js:2830-2835）：CSS 在 apply 时一次性全局注入
        // document.head + cleanup style.remove()。原实现把 style 挂在 BiliOnePage 组件内
        // 组件里，设置页没打开时侧栏 chip/rail 图标渲染路径上样式表不存在 → .bo-avatar 20px
        // 圆形失效、B站头像原图 500px 糊满（2026-12-04 浏览器实测抓出）。
        ctx.effect(() => {
          const style = document.createElement("style");
          style.setAttribute("data-dsh", CSS_TAG);
          style.textContent = CSS;
          document.head.append(style);
          return () => style.remove();
        }, "bili-one: css");
        disposes.push(ctx.slots.inject(
          "settings.section",
          () =>
            ctx.slots.register(
              { name: "settings.section", id: NS, order: 7, label: () => "刷B站" },
              () => h(BiliOneSection),
            ),
        ));
      } catch (e) {
        console.error("[bili-one] settings.section 注入失败（重复注入保护）:", e && e.message);
      }
      try {
        // 对齐 bili-scroll client.js:1095-1101：inject 回调里直接 register（回调被调
        // = 槽位就绪），判定交给 ScopeProbe（dropView/ensureView 切换）。旧两段式
        // （viewSlotReady 信号 + ensureView 延迟注册）在回调晚于探针 effect 时死锁不渲染。
        disposes.push(ctx.slots.inject("conversation.view", () => {
          ensureView();
          return () => dropView();
        }));
        disposes.push(ctx.slots.inject("conversation.input.left", () => ctx.slots.register({ name: "conversation.input.left", id: "bili-one-scope", order: 5 }, (props) => h(ScopeProbe, props || {}))));
      } catch (e) {
        console.error("[bili-one] conversation.view 注入失败:", e && e.message);
      }
      try {
        // 2026-12-08 修：侧栏图标原本只画 SVG、不给点击，宿主点了只 pin 不导航，主区永远空白。
        // 参考 dsh-bili-pond/client.js:2860 的姿势——panellist 注册完要自己调 layout.selectPanel(id)。
        disposes.push(ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({ name: "sidebar.panellist", id: "bili-one", order: 6, label: () => "刷B站" }, (owner) => h("div", {
          "data-bo-nav": "",
          role: "button",
          tabIndex: 0,
          title: "打开刷B站面板",
          onClick: boOpenPanel,
          onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); boOpenPanel(); } },
          style: { display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" },
        }, h(BiliIcon, { size: (owner && owner.size) || 16 })))));
      } catch (e) {
        console.error("[bili-one] sidebar.panellist 注入失败:", e && e.message);
      }
      try {
        disposes.push(ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: "bili-one" }, () => h(BiliOnePanel))));
      } catch (e) {
        console.error("[bili-one] main 面板注入失败:", e && e.message);
      }
      try {
        disposes.push(ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({ name: "sidebar.footer.action", id: "bili-one", order: 114 }, (owner) => h(BiliFooterChip, { wide: !!(owner && owner.wide) }))));
      } catch (e) {
        console.error("[bili-one] sidebar.footer.action 注入失败:", e && e.message);
      }

    // T3：悬浮播放窗挂 shell.overlay（widget 同一挂载点），不放 main、不抢面板
    try {
        disposes.push(ctx.slots.inject("shell.overlay", () => ctx.slots.register({ name: "shell.overlay", id: "bili-one-float", order: 1000 }, () => h(BiliFloat))));
    } catch (e) {
        console.error("[bili-one] shell.overlay 注入失败:", e && e.message);
    }
      if (disposes.length) console.info("[bili-one] 已登记 " + disposes.length + " 个可撤销注入（宿主卸载时调用 dispose）"); // 2026-12-04 修复：原在 apply 外层作用域引用局部变量 disposes → ReferenceError 使 bundle load 失败（浏览器 importErrors 抓出）
      // 2026-12-09 修：disposes 只收集不返回 = 宿主卸载时一个都撤不掉，热更新后槽位重复注册。
      return () => { for (const d of disposes) { try { if (typeof d === "function") d(); } catch {} } };
    }
    return { inject, apply };
  },
});
