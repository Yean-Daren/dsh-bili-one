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
 * 本版修复的旧面板问题：
 *   · WatchTab 用了不存在的 token（--dsw-alias-border/--dsw-alias-text）—— 正是
 *     scroll 2026-10-21 翻车案例 → 换实证存在的 border-l2 / label-secondary
 *   · 谷时段是写死的 noon/night 两槽 → 升级为可增删的时段表格（cfg.windows 数组，
 *     后端 lib/state.mjs valleyWindows 已支持，见同 commit）
 *   · 平铺一页无分组 → tab 三组（日常 / 账号 / 运行）
 *   · 主按钮写死颜色风险 → 统一 label-primary-foreground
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
      ".bo-input,.bo-select{background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-primary);font-size:12.5px;height:28px;padding:0 8px;min-width:180px;outline:none;font-family:inherit}",
      ".bo-input:focus-visible,.bo-select:focus-visible{border-color:var(--dsw-alias-brand-primary)}",
      ".bo-input.bo-wide{min-width:260px;width:100%;box-sizing:border-box}",
      ".bo-input.bo-num{min-width:88px;text-align:center}",
      "select.bo-input{color-scheme:light dark}",
      "select.bo-input option,select.bo-input optgroup{background-color:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a)}",
      ".bo-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2)}",
      ".bo-btn{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);border:none;border-radius:6px;font-size:12.5px;height:30px;padding:0 12px;cursor:pointer;font-family:inherit;white-space:nowrap}",
      ".bo-btn:disabled{opacity:.5;cursor:default}",
      ".bo-deps{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}",
      ".bo-dep{font-size:12px;line-height:18px;padding:1px 8px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}",
      ".bo-dep[data-ok]{color:var(--dsw-alias-state-success-primary, #3fae6a);border-color:currentColor}",
      ".bo-dep:not([data-ok]){color:var(--dsw-alias-state-error-primary);border-color:currentColor}",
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
    ].join("\n");

    const inject = ["slots", "layout"];
    const NS = "bili-one";
    const textOf = (locale, key, fallback) => {
      try { const v = locale && locale.t && locale.t(NS, key); if (v) return v; } catch (e) {}
      return fallback;
    };
    const ZH_FIELDS = {
  "autoEnabled": { label: "到谷时自动刷", hint: "关了就只能手动派轮" },
  "perDay": { label: "每天最多几轮", hint: "0 = 不自动刷（手动仍然可以）" },
  "dailyBudget": { label: "每天写操作上限", hint: "发评论/点赞这类写动作的闸门" },
  "interests": { label: "兴趣方向", hint: "逗号分隔，子代理挑片时优先往这些方向走" },
  "minViews": { label: "播放量下限", hint: "低于这个播放量的视频跳过（0=不限）" },
  "candMinViews": { label: "候选池入池门槛", hint: "被动沉淀候选条的最低播放量（默认 10000）" },
  "minAgeDays": { label: "最旧可挑天数", hint: "只挑最近 N 天内发布的（0=不限）" },
  "autoComment": { label: "允许自动发言", hint: "默认关 —— 发出去的东西由它自己把关，但开关在你手里" },
  "mentionName": { label: "评论署名", hint: "自动评论落款用的名字（@回复里也用它认你）" },
  "commentPerRound": { label: "每轮最多几条评论", hint: "一轮派活里的发言上限" },
  "tripleMode": { label: "三连模式", hint: "off=不三连；写回开关在下面单独控制" },
  "tripleCoin": { label: "投币枚数", hint: "1 或 2（B 站上限 2）" },
  "enableLikeWrites": { label: "允许点赞写回", hint: "关闭时点赞只记账不真写（写闸三开关之一）" },
  "enableFavoriteWrites": { label: "允许收藏写回", hint: "关闭时收藏只记账不真写" },
  "enableCoinWrites": { label: "允许投币写回", hint: "关闭时投币只记账不真写" },
  "dmMode": { label: "私信模式", hint: "off=不收不发；only=只发；both=收发都开" },
  "dmUid": { label: "私信对象 mid", hint: "0=发给登录账号自己；填谁的 mid 就发给谁" },
  "inboxOn": { label: "守护 @ 回复", hint: "有人 @/回复时按下面的节奏补回应" },
  "inboxOnceOnly": { label: "每条只回一次", hint: "同一条提醒不重复追问" },
  "inboxMaxRemind": { label: "最多提醒几次", hint: "单条提醒的补唤上限" },
  "inboxPerDay": { label: "每天回应上限", hint: "一天最多补几次 @ 回应" },
  "dynamicOn": { label: "允许自发动态", hint: "浏览后有值得公开分享的感想时发布" },
  "dynamicPerDay": { label: "每天动态上限", hint: "一天最多发几条" },
  "dynamicGapMin": { label: "两条间隔（分钟）", hint: "防止连发刷屏" },
  "shareOn": { label: "分享前先给你过目", hint: "开启后动态先私信给你确认再发（whale share 前置检查降级版）" },
  "shareTimes": { label: "确认等待（分钟）", hint: "超过这个时间没等到确认就先不发" },
  "shareGroups": { label: "确认提示词", hint: "私信里问你的那句话" },
  "memoryOn": { label: "记忆沉淀", hint: "把刷过的东西记进手账（note/memory）" },
  "memoryRefreshMin": { label: "记忆刷新间隔（分钟）", hint: "多久整理一次候选池" },
  "diaryOn": { label: "写刷站日记", hint: "每天一份浏览小结" },
  "diaryPrivateOn": { label: "日记含私密内容", hint: "关闭后日记只写公开浏览的部分" },
  "humanityOn": { label: "人味处理", hint: "发出去的评论/动态先过人味改写（humanism 血统）" },
  "ownerName": { label: "主人称呼", hint: "它怎么称呼你（写进日记与消息）" },
  "watchOn": { label: "随叫随到总开关", hint: "值班轮守着这个会话" },
  "watchDm": { label: "盯私信", hint: "新私信当作唤醒词" },
  "watchAt": { label: "盯 @", hint: "被 @ 当作唤醒词" },
  "watchInterval": { label: "值班轮询（秒）", hint: "多久看一次有没有人叫" },
  "pythonPath": { label: "python 路径", hint: "留空用 PATH 里的；跑 MCP 桥用的" },
  "ytdlpPath": { label: "yt-dlp 路径", hint: "留空用 PATH 里的；下片源用的" },
  "dataDir": { label: "数据目录", hint: "凭据/候选池/日志的存放地；留空用默认" },
  "workspace": { label: "「看过的视频」限定工作区", hint: "填工作区路径后只有该工作区的会话显示刷站 tab；留空不限制（scroll index.js:3010 同款）" },
  "subProvider": { label: "子代理 provider", hint: "派轮扫描用的模型商；留空跟宿主走" },
  "subModel": { label: "子代理 model", hint: "派轮扫描用的模型 id" },
  "maxMediaSeconds": { label: "看片预算（秒）", hint: "0=不限；单次派活看视频的总秒数上限（humanism maxMediaSeconds）" },
  "maxReadTokens": { label: "读稿预算（token）", hint: "单次派活读字幕/简介的 token 上限" },
  "watchFrames": { label: "抽帧数", hint: "看视频时抽几帧画面（默认 8）" },
  "watchDetail": { label: "看片画质", hint: "low 省钱 / med 均衡 / high 认字" },
  "reportLevel": { label: "战报详略", hint: "full=全量 / brief=只报重点 / off=不报" },
  "notifyType": { label: "通知方式", hint: "off=不推；webhook=推到网址；command=跑本地命令" },
  "notifyUrl": { label: "webhook 地址", hint: "notifyType=webhook 时用" },
  "notifyCmd": { label: "通知命令", hint: "notifyType=command 时用（收到通知就跑这条）" },
    };
    const EN_FIELDS = {
  "autoEnabled": { label: "Auto-surf in valley hours", hint: "Off = manual rounds only" },
  "perDay": { label: "Max rounds per day", hint: "0 = no auto-surf (manual still works)" },
  "dailyBudget": { label: "Daily write budget", hint: "Gate for writes (comments/likes)" },
  "interests": { label: "Interest topics", hint: "Comma-separated; subagent prefers these when picking" },
  "minViews": { label: "Min views", hint: "Skip videos below this view count (0 = no limit)" },
  "candMinViews": { label: "Candidate pool threshold", hint: "Min views for passive candidate entries (default 10000)" },
  "minAgeDays": { label: "Max age (days)", hint: "Only pick videos published within N days (0 = no limit)" },
  "autoComment": { label: "Allow auto comments", hint: "Off by default - it self-censors, but the switch is yours" },
  "mentionName": { label: "Comment signature", hint: "Name used to sign auto comments (also identifies you in @-replies)" },
  "commentPerRound": { label: "Comments per round", hint: "Max comments in one round" },
  "tripleMode": { label: "Triple-action mode", hint: "off = disabled; write-back switches below control writes" },
  "tripleCoin": { label: "Coins per triple", hint: "1 or 2 (Bilibili caps at 2)" },
  "enableLikeWrites": { label: "Allow like writes", hint: "When off, likes are logged only (one of three write gates)" },
  "enableFavoriteWrites": { label: "Allow favorite writes", hint: "When off, favorites are logged only" },
  "enableCoinWrites": { label: "Allow coin writes", hint: "When off, coins are logged only" },
  "dmMode": { label: "DM mode", hint: "off = none; only = send only; both = send and receive" },
  "dmUid": { label: "DM target mid", hint: "0 = the logged-in account itself; otherwise send to that mid" },
  "inboxOn": { label: "Watch @ replies", hint: "Respond to @/replies on the schedule below" },
  "inboxOnceOnly": { label: "Reply once per item", hint: "No repeated follow-ups for the same reminder" },
  "inboxMaxRemind": { label: "Max reminders", hint: "Follow-up cap per reminder" },
  "inboxPerDay": { label: "Daily response cap", hint: "Max @ responses per day" },
  "dynamicOn": { label: "Allow spontaneous posts", hint: "Publish when a browse yields something worth sharing" },
  "dynamicPerDay": { label: "Posts per day", hint: "Max posts per day" },
  "dynamicGapMin": { label: "Min gap (minutes)", hint: "Prevents burst posting" },
  "shareOn": { label: "Show you before sharing", hint: "DM you for confirmation first (whale share pre-check, adapted)" },
  "shareTimes": { label: "Confirm wait (minutes)", hint: "Skip posting if no confirmation within this time" },
  "shareGroups": { label: "Confirmation prompt", hint: "The question it DMs you" },
  "memoryOn": { label: "Memory capture", hint: "Log browsed items into notes (note/memory)" },
  "memoryRefreshMin": { label: "Memory refresh (minutes)", hint: "How often to tidy the candidate pool" },
  "diaryOn": { label: "Write surf diary", hint: "One browsing summary per day" },
  "diaryPrivateOn": { label: "Diary includes private", hint: "Off = diary covers public browsing only" },
  "humanityOn": { label: "Humanize pass", hint: "Route comments/posts through humanize rewrite (humanism lineage)" },
  "ownerName": { label: "Owner name", hint: "What it calls you (used in diary and messages)" },
  "watchOn": { label: "On-call master switch", hint: "Duty loop watches this session" },
  "watchDm": { label: "Watch DMs", hint: "New DM acts as a wake word" },
  "watchAt": { label: "Watch @", hint: "Being @-mentioned acts as a wake word" },
  "watchInterval": { label: "Duty poll (seconds)", hint: "How often to check for calls" },
  "pythonPath": { label: "python path", hint: "Empty = PATH; used by the MCP bridge" },
  "ytdlpPath": { label: "yt-dlp path", hint: "Empty = PATH; used for video sources" },
  "dataDir": { label: "Data directory", hint: "Where credentials/candidates/logs live; empty = default" },
  "workspace": { label: "'Watched' workspace filter", hint: "Set a workspace path so only that workspace shows the surf tab; empty = unrestricted (scroll index.js:3010)" },
  "subProvider": { label: "Subagent provider", hint: "LLM provider for scan rounds; empty = follow host" },
  "subModel": { label: "Subagent model", hint: "Model id for scan rounds" },
  "maxMediaSeconds": { label: "Media budget (sec)", hint: "0 = no limit; total seconds of video per round (humanism)" },
  "maxReadTokens": { label: "Read budget (token)", hint: "Token cap for subtitles/descriptions per round" },
  "watchFrames": { label: "Frames per video", hint: "How many frames to sample (default 8)" },
  "watchDetail": { label: "Video quality", hint: "low = cheap / med = balanced / high = readable text" },
  "reportLevel": { label: "Report detail", hint: "full = everything / brief = highlights / off = silent" },
  "notifyType": { label: "Notify via", hint: "off = none; webhook = POST to URL; command = run local command" },
  "notifyUrl": { label: "Webhook URL", hint: "Used when notifyType = webhook" },
  "notifyCmd": { label: "Notify command", hint: "Used when notifyType = command (runs on notify)" },
    };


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

    /* ── 小组件（scroll 的交互件 + whale 的行式布局） ── */
    function Switch({ on, onChange, disabled }) {
      return h(
        "label",
        { className: "bo-switch", style: { display: "inline-flex", alignItems: "center", gap: 8, cursor: disabled ? "default" : "pointer" } },
        h("input", { type: "checkbox", role: "switch", "aria-checked": Boolean(on), checked: Boolean(on), disabled: Boolean(disabled), onChange: (e) => onChange(e.target.checked), style: { accentColor: "var(--dsw-alias-brand-primary)", width: 16, height: 16, margin: 0 } }),
h("span", { style: { fontSize: 12.5 } }, on ? textOf(ctx.locale, "ui.sw.on", "开") : textOf(ctx.locale, "ui.sw.off", "关")),
      );
    }
    function Row({ label, hint, control }) {
      return h(
        "div",
        { className: "bo-row" },
        h("div", null, h("div", { className: "bo-label" }, label), hint ? h("div", { className: "bo-hint" }, hint) : null),
        control,
      );
    }
    function ToggleRow({ label, note, on, onChange, disabled }) {
      return h(Row, { label, hint: note, control: h(Switch, { on, onChange, disabled }) });
    }

    /* ── 字段表（whale 的 FIELDS 唯一真相；谷时段表格单独成组，不进这张表） ── */
    const GROUPS = ["刷站", "挑片", "互动闸", "私信与@", "动态分享", "记忆日记", "随叫随到", "运行环境", "通知"];
    const FIELDS = [
      { group: "刷站", kind: "switch", path: ["autoEnabled"], key: "f.autoEnabled", label: "到谷时自动刷", hint: "关了就只能手动派轮" },
      { group: "刷站", kind: "number", path: ["perDay"], key: "f.perDay", label: "每天最多几轮", hint: "0 = 不自动刷（手动仍然可以）" },
      { group: "互动闸", kind: "number", path: ["dailyBudget"], key: "f.dailyBudget", label: "每天写操作上限", hint: "发评论/点赞这类写动作的闸门" },
      { group: "挑片", kind: "text", path: ["interests"], key: "f.interests", label: "兴趣方向", hint: "逗号分隔，子代理挑片时优先往这些方向走" },
      { group: "挑片", kind: "number", path: ["minViews"], key: "f.minViews", label: "播放量下限", hint: "低于这个播放量的视频跳过（0=不限）" },
      { group: "挑片", kind: "number", path: ["candMinViews"], key: "f.candMinViews", label: "候选池入池门槛", hint: "被动沉淀候选条的最低播放量（默认 10000）" },
      { group: "挑片", kind: "number", path: ["minAgeDays"], key: "f.minAgeDays", label: "最旧可挑天数", hint: "只挑最近 N 天内发布的（0=不限）" },
      { group: "互动闸", kind: "switch", path: ["autoComment"], key: "f.autoComment", label: "允许自动发言", hint: "默认关 —— 发出去的东西由它自己把关，但开关在你手里" },
      { group: "互动闸", kind: "text", path: ["mentionName"], key: "f.mentionName", label: "评论署名", hint: "自动评论落款用的名字（@回复里也用它认你）" },
      { group: "互动闸", kind: "number", path: ["commentPerRound"], key: "f.commentPerRound", label: "每轮最多几条评论", hint: "一轮派活里的发言上限" },
      { group: "互动闸", kind: "select", path: ["tripleMode"], key: "f.tripleMode", label: "三连模式", hint: "off=不三连；写回开关在下面单独控制", options: ["off", "like", "coin", "fav", "like_fav", "triple"] },
      { group: "互动闸", kind: "number", path: ["tripleCoin"], key: "f.tripleCoin", label: "投币枚数", hint: "1 或 2（B 站上限 2）" },
      { group: "互动闸", kind: "switch", path: ["enableLikeWrites"], key: "f.enableLikeWrites", label: "允许点赞写回", hint: "关闭时点赞只记账不真写（写闸三开关之一）" },
      { group: "互动闸", kind: "switch", path: ["enableFavoriteWrites"], key: "f.enableFavoriteWrites", label: "允许收藏写回", hint: "关闭时收藏只记账不真写" },
      { group: "互动闸", kind: "switch", path: ["enableCoinWrites"], key: "f.enableCoinWrites", label: "允许投币写回", hint: "关闭时投币只记账不真写" },
      { group: "私信与@", kind: "select", path: ["dmMode"], key: "f.dmMode", label: "私信模式", hint: "off=不收不发；only=只发；both=收发都开", options: ["off", "only", "both"] },
      { group: "私信与@", kind: "number", path: ["dmUid"], key: "f.dmUid", label: "私信对象 mid", hint: "0=发给登录账号自己；填谁的 mid 就发给谁" },
      { group: "私信与@", kind: "switch", path: ["inboxOn"], key: "f.inboxOn", label: "守护 @ 回复", hint: "有人 @/回复时按下面的节奏补回应" },
      { group: "私信与@", kind: "switch", path: ["inboxOnceOnly"], key: "f.inboxOnceOnly", label: "每条只回一次", hint: "同一条提醒不重复追问" },
      { group: "私信与@", kind: "number", path: ["inboxMaxRemind"], key: "f.inboxMaxRemind", label: "最多提醒几次", hint: "单条提醒的补唤上限" },
      { group: "私信与@", kind: "number", path: ["inboxPerDay"], key: "f.inboxPerDay", label: "每天回应上限", hint: "一天最多补几次 @ 回应" },
      { group: "动态分享", kind: "switch", path: ["dynamicOn"], key: "f.dynamicOn", label: "允许自发动态", hint: "浏览后有值得公开分享的感想时发布" },
      { group: "动态分享", kind: "number", path: ["dynamicPerDay"], key: "f.dynamicPerDay", label: "每天动态上限", hint: "一天最多发几条" },
      { group: "动态分享", kind: "number", path: ["dynamicGapMin"], key: "f.dynamicGapMin", label: "两条间隔（分钟）", hint: "防止连发刷屏" },
      { group: "动态分享", kind: "switch", path: ["shareOn"], key: "f.shareOn", label: "分享前先给你过目", hint: "开启后动态先私信给你确认再发（whale share 前置检查降级版）" },
      { group: "动态分享", kind: "number", path: ["shareTimes"], key: "f.shareTimes", label: "确认等待（分钟）", hint: "超过这个时间没等到确认就先不发" },
      { group: "动态分享", kind: "text", path: ["shareGroups"], key: "f.shareGroups", label: "确认提示词", hint: "私信里问你的那句话" },
      { group: "记忆日记", kind: "switch", path: ["memoryOn"], key: "f.memoryOn", label: "记忆沉淀", hint: "把刷过的东西记进手账（note/memory）" },
      { group: "记忆日记", kind: "number", path: ["memoryRefreshMin"], key: "f.memoryRefreshMin", label: "记忆刷新间隔（分钟）", hint: "多久整理一次候选池" },
      { group: "记忆日记", kind: "switch", path: ["diaryOn"], key: "f.diaryOn", label: "写刷站日记", hint: "每天一份浏览小结" },
      { group: "记忆日记", kind: "switch", path: ["diaryPrivateOn"], key: "f.diaryPrivateOn", label: "日记含私密内容", hint: "关闭后日记只写公开浏览的部分" },
      { group: "记忆日记", kind: "switch", path: ["humanityOn"], key: "f.humanityOn", label: "人味处理", hint: "发出去的评论/动态先过人味改写（humanism 血统）" },
      { group: "记忆日记", kind: "text", path: ["ownerName"], key: "f.ownerName", label: "主人称呼", hint: "它怎么称呼你（写进日记与消息）" },
      { group: "随叫随到", kind: "switch", path: ["watchOn"], key: "f.watchOn", label: "随叫随到总开关", hint: "值班轮守着这个会话" },
      { group: "随叫随到", kind: "switch", path: ["watchDm"], key: "f.watchDm", label: "盯私信", hint: "新私信当作唤醒词" },
      { group: "随叫随到", kind: "switch", path: ["watchAt"], key: "f.watchAt", label: "盯 @", hint: "被 @ 当作唤醒词" },
      { group: "随叫随到", kind: "number", path: ["watchInterval"], key: "f.watchInterval", label: "值班轮询（秒）", hint: "多久看一次有没有人叫" },
      { group: "运行环境", kind: "text", path: ["pythonPath"], key: "f.pythonPath", label: "python 路径", hint: "留空用 PATH 里的；跑 MCP 桥用的" },
      { group: "运行环境", kind: "text", path: ["ytdlpPath"], key: "f.ytdlpPath", label: "yt-dlp 路径", hint: "留空用 PATH 里的；下片源用的" },
      { group: "运行环境", kind: "text", path: ["dataDir"], key: "f.dataDir", label: "数据目录", hint: "凭据/候选池/日志的存放地；留空用默认" },
      { group: "运行环境", kind: "text", path: ["workspace"], key: "f.workspace", label: "「看过的视频」限定工作区", hint: "填工作区路径后只有该工作区的会话显示刷站 tab；留空不限制（scroll index.js:3010 同款）" },
      { group: "运行环境", kind: "text", path: ["subProvider"], key: "f.subProvider", label: "子代理 provider", hint: "派轮扫描用的模型商；留空跟宿主走" },
      { group: "运行环境", kind: "text", path: ["subModel"], key: "f.subModel", label: "子代理 model", hint: "派轮扫描用的模型 id" },
      { group: "运行环境", kind: "number", path: ["maxMediaSeconds"], key: "f.maxMediaSeconds", label: "看片预算（秒）", hint: "0=不限；单次派活看视频的总秒数上限（humanism maxMediaSeconds）" },
      { group: "运行环境", kind: "number", path: ["maxReadTokens"], key: "f.maxReadTokens", label: "读稿预算（token）", hint: "单次派活读字幕/简介的 token 上限" },
      { group: "运行环境", kind: "number", path: ["watchFrames"], key: "f.watchFrames", label: "抽帧数", hint: "看视频时抽几帧画面（默认 8）" },
      { group: "运行环境", kind: "select", path: ["watchDetail"], key: "f.watchDetail", label: "看片画质", hint: "low 省钱 / med 均衡 / high 认字", options: ["low", "med", "high"] },
      { group: "运行环境", kind: "select", path: ["reportLevel"], key: "f.reportLevel", label: "战报详略", hint: "full=全量 / brief=只报重点 / off=不报", options: ["full", "brief", "off"] },
      { group: "通知", kind: "select", path: ["notifyType"], key: "f.notifyType", label: "通知方式", hint: "off=不推；webhook=推到网址；command=跑本地命令", options: ["off", "webhook", "command"] },
      { group: "通知", kind: "text", path: ["notifyUrl"], key: "f.notifyUrl", label: "webhook 地址", hint: "notifyType=webhook 时用" },
      { group: "通知", kind: "text", path: ["notifyCmd"], key: "f.notifyCmd", label: "通知命令", hint: "notifyType=command 时用（收到通知就跑这条）" },
    ];

    /* ── 谷时段只读展示（scroll client.js:176 win 只读语义：编辑交给 DSH 原生设置页，插件面板不做增删编辑器） ── */
    const DEFAULT_WINDOWS = [
      { label: "中午谷时", start: "12:00", end: "14:00", off: false },
      { label: "晚上谷时", start: "18:00", end: "09:00", off: false },
    ];
    function WindowsReadonly({ windows }) {
      const list = Array.isArray(windows) && windows.length ? windows : DEFAULT_WINDOWS;
      return h(
        "div",
        { className: "bo-sub" },
        list.map((w, i) =>
          h(
            "div",
            { key: (w && w.label) || "row-" + i, className: "bo-row" },
            h("span", { className: "bo-label" }, w.label || (textOf(ctx.locale, "ui.win.slot", "时段 ") + (i + 1))),
            h("span", { className: "bo-note" }, (w.start || "12:00") + " 到 " + (w.end || "14:00")),
            h("span", { className: w.off === true ? "bo-wtag bo-wtag-off" : "bo-wtag bo-wtag-on" }, w.off === true ? "停用" : "启用"),
          ),
        ),
        h("div", { className: "bo-note", style: { marginTop: 4 } }, "时段的增删与时间在 DSH 原生设置页编辑（右上角「打开配置文件」，scroll 同款分工）"),
      );
    }
    function BiliOneSection() {
      const [cfg, setCfg] = useState(null);
      const [defaults, setDefaults] = useState({});
      const [status, setStatus] = useState(null);
      const [msg, setMsg] = useState("");
      const [err, setErr] = useState("");
      const [busy, setBusy] = useState("");
      const [qr, setQr] = useState(null);
      const [cookie, setCookie] = useState({ sessdata: "", bili_jct: "", buvid3: "", dedeuserid: "" });
      const [direction, setDirection] = useState("");
      const [tab, setTab] = useState("daily");
      const [autoOn, setAutoOn] = useState(true);
      const [wsList, setWsList] = useState([]); // 工作区下拉（GET /workspaces，scroll client.js:369 懒加载姿势）
      useEffect(() => {
        let alive = true;
        try { api("GET", "/workspaces").then((r) => { if (alive && r && r.ok) setWsList(r.workspaces || []); }).catch(() => {}); } catch {}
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
          setAutoOn((c.config || {}).autoEnabled !== false);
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
              if (f.path[0] === "autoEnabled") setAutoOn(v);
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
        return h("input", {
          className: "bo-input bo-wide",
          type: "text",
          value: value == null ? "" : String(value),
          placeholder: def == null ? "" : `默认：${def}`,
          onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
        });
      if (f.kind === "select") {
        const opts = f.options || [];
        return h(
          "select",
          { className: "bo-input", value: String(v), onChange: (e) => set(f.path, e.target.value), disabled: !!f.readOnly, "aria-label": textOf(ctx.locale, f.key + ".label", f.label) },
          opts.map((o) => h("option", { key: o, value: o }, o)),
        );
      }
      };

      const badges = [
        h("span", { key: "l", className: "bo-badge", "data-good": st.loggedIn ? "" : undefined, "data-warn": st.loggedIn ? undefined : "" }, st.loggedIn ? "已登录" : "未登录"),
        h("span", { key: "t", className: "bo-badge" }, `今天 ${st.today || "-"}：已刷 ${st.count ?? 0}/${st.perDay ?? "-"} 轮`),
        h("span", { key: "s", className: "bo-badge", "data-good": st.tickAlive ? "" : undefined }, `调度${st.tickAlive ? "在跑" : "没跑"}`),
        h("span", { key: "w", className: "bo-badge" }, `写闸门 日${traffic.writeDay ?? 0}/${traffic.writeDaily ?? "-"} 时${traffic.writeHour ?? 0}/${traffic.writeHourly ?? "-"}`),
        traffic.pausedUntil ? h("span", { key: "p", className: "bo-badge", "data-warn": "" }, `⚠️ 暂停到 ${new Date(traffic.pausedUntil).toLocaleString("zh-CN", { hour12: false })}`) : null,
        st.lastRunAt ? h("span", { key: "r", className: "bo-badge" }, `上次 ${new Date(st.lastRunAt).toLocaleString("zh-CN", { hour12: false })}`) : null,
      ].filter(Boolean);

      return h(
        "div",
        { className: "bo" },
                h("h3", { className: "bo-title" }, "刷B站 · 一条鱼"),
        h(
          "p",
          { className: "bo-intro" },
          "扫一次码，剩下的事（挑片、读字幕、看画面、写手账、偶尔发一条）都自己来。",
          "这台机器上原来有三个刷 B站 的插件，这里是它们合起来的那一个 —— 别的入口别再开，会重复操作。",
        ),
        h("div", { className: "bo-badges" }, badges),
        traffic.pausedUntil ? h("div", { className: "bo-err" }, `暂停原因：${traffic.pauseReason || ""}`) : null,

        h("div", { className: "bo-tabs", role: "tablist" },
          [["daily", "日常"], ["account", "账号"], ["run", "运行"]].map(([v, label]) =>
            h("button", { key: v, className: "bo-tab", "aria-selected": tab === v ? "true" : "false", onClick: () => setTab(v) }, label))),

        /* ── 日常（tab 泄漏修复：谷时段+分组只在 daily tab 渲染；保存按钮进 tab 栏右侧，scroll :132 同款） ── */
        tab === "daily" && h("div", { className: "bo-actions", style: { borderTop: "none", paddingTop: 0, marginTop: 6 } },
          h("div", { className: "bo-group" }, "谷时段（在原生设置页编辑）"),
          h(WindowsReadonly, { windows: windows }),
        ),
        GROUPS.map((g) =>
          h(
            "div",
            { key: g, hidden: tab !== "daily" },
            h("div", { className: "bo-group", style: { marginTop: 8 } }, textOf(ctx.locale, "group." + g, g)),
            h(
              "div",
              { className: "bo-rows" },
              FIELDS.filter((f) => f.group === g).map((f) => {
                const v = getPath(cfg || {}, f.path);
                return h(Row, { key: f.path.join("."), label: textOf(ctx.locale, f.key + ".label", f.label), hint: f.hint ? textOf(ctx.locale, f.key + ".hint", f.hint) : null, control: fieldControl({ ...f, value: v }) });
              }),
            ),
          ),
        ),
        h(
          "div",
          { className: "bo-actions", hidden: tab !== "daily" },
          h("button", { className: "bo-btn", disabled: busy === "save", onClick: save, title: cfg && savedRef.current && JSON.stringify(cfg) !== savedRef.current ? "有未保存的修改" : "没有改动" }, busy === "save" ? "保存中…" : "保存"),
          h("button", { className: "bo-btn2 bo-btn", disabled: busy !== "", onClick: load }, "刷新"),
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
                    control: h("input", {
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
                control: h("input", { className: "bo-input bo-wide", type: "text", value: direction, placeholder: "例如：DSH 插件 / 鬼畜 / 猫咪", onChange: (e) => setDirection(e.target.value) }),
              }),
              h("div", { className: "bo-field" },
                h("label", { className: "bo-label" }, "「看过的视频」限定工作区"),
                h("input", { className: "bo-input bo-wide", type: "text", list: "bo-ws-list", value: (cfg && cfg.workspace) || "", placeholder: "留空=所有会话都显示；填工作区路径（如 E:/Workarea/labs）=只在该工作区的会话显示",
                  onChange: (e) => { try { api("POST", "/config", { config: Object.assign({}, cfg, { workspace: e.target.value }) }).then(() => { if (CTX && CTX.layout && CTX.layout.refresh) try { CTX.layout.refresh(); } catch {} }); } catch {} } })),
                h("datalist", { id: "bo-ws-list" },
                  wsList.map((w) => h("option", { key: w.id || w.path, value: w.path }, w.title || w.path))),
              h(
                "div",
                { className: "bo-actions" },
                h("button", { className: "bo-btn", disabled: busy === "run", onClick: doRun }, busy === "run" ? textOf(ctx.locale, "ui.running", "派出中…") : textOf(ctx.locale, "ui.run", "派一轮")),
              ),
              h(textOf(ctx.locale, "ui.setupHint", "div"), { className: "bo-hint", style: { marginTop: 10 } }, "装完先点「扫码登录」（账号页），再回来「派一轮」：搜到 → 读字幕 → 抽一张分镜 → 写手账，四段都通了才算真能用。"),
              st.lastTopBvid ? h("div", { className: "bo-hint" }, `${textOf(ctx.locale, "ui.lastTop", "上一个看完的：")}${st.lastTopBvid}`) : null,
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
        ensureView(); // 挂载即注册（scroll client.js 姿势）：先给 tab，判定不属于本插件再撤——2026-12-06 主人「刷过的视频没了」，先 drop 再问宿主的空窗是根因
        const sid = String(sessionId || "");
        // 拿不到 sessionId（槽位没给/老宿主）：照常显示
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

      const load = (page) => {
        const st = readState();
        const q = page && page.max ? "&max=" + encodeURIComponent(page.max) + "&viewAt=" + encodeURIComponent(page.viewAt || "") : "";
        api("GET", "/history?ps=" + PS + q)
          .then((d) => {
            if (!d) return;
            setRows((d.list) || []);
            setCursor(d.cursor || null);
          })
          .catch((e) => setErr(String(e && e.message ? e.message : e)));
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
        const meta = [String(it.badge || ""), String(it.author || ""), String(it.duration || ""), it.seen ? textOf(ctx.locale, "ui.wt.watchedAt", "看于 ") + it.seen : ""].filter(Boolean).join(" · ");
        return h("a", { key: it.bvid || "idx-" + i, className: "bo-wt-card", href: href, target: "_blank", rel: "noreferrer" },
          cover ? h("img", { className: "bo-wt-cover", src: cover, alt: "", loading: "lazy" }) : h("div", { className: "bo-wt-cover bo-wt-cover-ph", "aria-hidden": "true" }),
          h("div", { className: "bo-wt-t" }, it.title || textOf(ctx.locale, "ui.wt.noTitle", "(无标题)")),
          meta ? h("div", { className: "bo-wt-meta" }, meta) : null,
        );
      };

      if (err)
        return h("div", { className: "bo-wt-note" }, textOf(ctx.locale, "ui.wt.histErr", "历史读取："), err, " ",
          h("button", { className: "bo-btn2 bo-btn", style: { height: 26 }, onClick: () => setNonce((n) => n + 1) }, textOf(ctx.locale, "ui.wt.retry", "重试")));
      if (rows === null) return h("div", { className: "bo-wt-note" }, textOf(ctx.locale, "ui.wt.loading", "加载中…"));
      if (!rows.length) return h("div", { className: "bo-wt-note" }, textOf(ctx.locale, "ui.wt.empty", "div"));
      return h("div", { className: "bo-wt-wrap", ref: wrapRef },
        badges.length ? h("div", { className: "bo-wt-chips", role: "tablist" }, chip(textOf(ctx.locale, "ui.wt.all", "全部"), ""), badges.slice(0, 6).map((b) => chip(b, b))) : null,
        h("div", { className: "bo-wt-grid" }, shown.map(card)),
        h("div", { className: "bo-wt-pager" },
          h("button", { className: "bo-btn2 bo-btn", disabled: !cursor || !cursor.max, onClick: () => goPage(1) }, textOf(ctx.locale, "ui.wt.next", "下一页")),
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
      try {
        if (CTX && CTX.layout && CTX.layout.selectPanel) CTX.layout.selectPanel("bili-one");
      } catch {}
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
      if (!st.enabled) return { c: "#e2b93b", t: textOf(ctx.locale, "ui.dot.stopped", "已停用") };
      if (!st.loggedIn) return { c: "var(--dsw-alias-label-tertiary)", t: textOf(ctx.locale, "ui.dot.loggedOut", "未登录") };
      return { c: "#3fae6a", t: textOf(ctx.locale, "ui.dot.running", "运行中") };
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

    function BiliOnePage() {
      const { st, err, refresh } = useBiliStatus();
      const dot = boDot(st);
      const [depsState, setDepsState] = useState(null);
      useEffect(() => {
        let alive = true;
        // 体检惰性：/deps 单独拉，失败静默（横条只是展示，不阻塞设置页）
        api("GET", "/deps").then((r) => { if (alive && r && r.ok) setDepsState(r); }).catch(() => {});
        return () => { alive = false; };
      }, []);
      const used = st ? `${st.count}/${st.perDay}` : "…";
      const mode = st ? (st.autoMode === "off" ? textOf(ctx.locale, "ui.mode.manual", "手动") : st.autoMode === "valley" ? textOf(ctx.locale, "ui.mode.valley", "谷时") : String(st.autoMode)) : "…";
      return h(
        "div",
        { className: "bo bo-page" },
        h("h2", { className: "bo-title" }, textOf(ctx.locale, "ui.title", "刷B站")),
        h(
          "div",
          { className: "bo-status" },
          h("span", { className: "bo-dot", style: { background: dot.c } }),
          h("span", { className: "bo-status-t" }, dot.t),
          h("span", { className: "bo-status-m" }, `${textOf(ctx.locale, "ui.today", "今日 ")}${used} · ${mode}`),
          h("span", { style: { flex: 1 } }),
          h("button", { className: "bo-btn2 bo-btn", style: { height: 26 }, onClick: refresh }, textOf(ctx.locale, "ui.refresh", "刷新")),
        ),
        err ? h("div", { className: "bo-status-err" }, textOf(ctx.locale, "ui.statusErr", "状态读取："), err) : null,
        // 依赖体检横条（whale deps() 同款：✓/✗ 一眼看完，✗ 给出修法）
        depsState && Array.isArray(depsState.deps)
          ? h(
              "div",
              { className: "bo-deps" },
              depsState.deps.map((d, i) =>
                h("span", { key: d.name || i, className: "bo-dep", "data-ok": d.ok ? "" : undefined, title: d.hint || "" },
                  (d.ok ? "✓ " : "✗ ") + d.name,
                ),
              ),
            )
          : null,
        /* WatchTab 不再嵌入面板（主人 2026-12-05 路径单一性裁决）：侧栏「刷B站」=控制台，
         * 会话顶部「刷过的视频」tab=看历史，scroll 同款分工，两入口不再指向同一内容 */
      );
    }

    // 账号卡数据：GET /me（后端 5min 缓存；前端 5min 轮询，两次轮询最多一次真打 B 站 API）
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
        const railTitle = (m ? (m.name || textOf(ctx.locale, "ui.rail.account", "B站账号")) + " · " : "") + textOf(ctx.locale, "ui.rail.openPanel", "打开刷B站面板");
        return h(
          "button",
          {
            className: "bo-rail",
            title: railTitle,
            "aria-label": m ? textOf(ctx.locale, "ui.rail.account", "B站账号") + " " + (m.name || "") : textOf(ctx.locale, "ui.rail.open", "刷B站"),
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
            title: (m ? (m.name || textOf(ctx.locale, "ui.rail.account", "B站账号")) + " · " : "") + textOf(ctx.locale, "ui.rail.openPanel", "打开刷B站面板"),
            "aria-label": m ? textOf(ctx.locale, "ui.rail.account", "B站账号") + " " + (m.name || "") : textOf(ctx.locale, "ui.rail.open", "刷B站"),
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
    const UI_ZH = {
      "ui.sw.on": "开",
      "ui.sw.off": "关",
      "ui.win.slot": "时段 ",
      "group.刷站": "刷站",
      "group.挑片": "挑片",
      "group.互动闸": "互动闸",
      "group.私信与@": "私信与@",
      "group.动态分享": "动态分享",
      "group.记忆日记": "记忆日记",
      "group.随叫随到": "随叫随到",
      "group.运行环境": "运行环境",
      "group.通知": "通知",
      "ui.dot.stopped": "已停用",
      "ui.dot.loggedOut": "未登录",
      "ui.dot.running": "运行中",
      "ui.mode.manual": "手动",
      "ui.mode.valley": "谷时",
      "ui.title": "刷B站",
      "ui.today": "今日 ",
      "ui.refresh": "刷新",
      "ui.statusErr": "状态读取：",
      "ui.run": "派一轮",
      "ui.running": "派出中…",
      "ui.lastTop": "上一个看完的：",
      "ui.setupHint": "div",
      "ui.wt.watchedAt": "看于 ",
      "ui.wt.noTitle": "(无标题)",
      "ui.wt.histErr": "历史读取：",
      "ui.wt.retry": "重试",
      "ui.wt.loading": "加载中…",
      "ui.wt.empty": "div",
      "ui.wt.all": "全部",
      "ui.wt.next": "下一页",
      "ui.rail.account": "B站账号",
      "ui.rail.open": "刷B站",
      "ui.rail.openPanel": "打开刷B站面板",
    };
    const UI_EN = {
      "ui.sw.on": "On",
      "ui.sw.off": "Off",
      "ui.win.slot": "Window ",
      "group.刷站": "Surfing",
      "group.挑片": "Picking",
      "group.互动闸": "Interaction gates",
      "group.私信与@": "DMs & mentions",
      "group.动态分享": "Sharing",
      "group.记忆日记": "Memory & diary",
      "group.随叫随到": "On-call",
      "group.运行环境": "Runtime",
      "group.通知": "Notifications",
      "ui.dot.stopped": "Disabled",
      "ui.dot.loggedOut": "Not logged in",
      "ui.dot.running": "Running",
      "ui.mode.manual": "Manual",
      "ui.mode.valley": "Valley hours",
      "ui.title": "Surf Bilibili",
      "ui.today": "Today ",
      "ui.refresh": "Refresh",
      "ui.statusErr": "Status error: ",
      "ui.run": "Run one round",
      "ui.running": "Dispatching…",
      "ui.lastTop": "Last watched: ",
      "ui.setupHint": "After install, run \"Scan QR to log in\" (Account tab) first, then come back and hit \"Run one round\": search -> read subtitles -> grab a storyboard frame -> write notes. All four passing means it really works.",
      "ui.wt.watchedAt": "Watched ",
      "ui.wt.noTitle": "(untitled)",
      "ui.wt.histErr": "History error: ",
      "ui.wt.retry": "Retry",
      "ui.wt.loading": "Loading…",
      "ui.wt.empty": "Nothing in this filter yet - run a round first.",
      "ui.wt.all": "All",
      "ui.wt.next": "Next",
      "ui.rail.account": "Bilibili account",
      "ui.rail.open": "Surf Bilibili",
      "ui.rail.openPanel": "Open surf panel",
    };
        ctx.effect(() => { try { ctx.locale.register(NS, { zh: { ...ZH_FIELDS, ...UI_ZH }, en: { ...EN_FIELDS, ...UI_EN } }); } catch (e) { try { console.warn("[bili-one] locale.register", e); } catch (_e) {} } }, "bili-one: locale");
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
        disposes.push(ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({ name: "sidebar.panellist", id: "bili-one", order: 6, label: () => "刷B站" }, (owner) => h(BiliIcon, { size: (owner && owner.size) || 16 }))));
      } catch (e) {
        console.error("[bili-one] sidebar.panellist 注入失败:", e && e.message);
      }
      try {
        disposes.push(ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: "bili-one" }, () => h(BiliOnePage))));
      } catch (e) {
        console.error("[bili-one] main 面板注入失败:", e && e.message);
      }
      try {
        disposes.push(ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({ name: "sidebar.footer.action", id: "bili-one", order: 114 }, (owner) => h(BiliFooterChip, { wide: !!(owner && owner.wide) }))));
      } catch (e) {
        console.error("[bili-one] sidebar.footer.action 注入失败:", e && e.message);
      }
      if (disposes.length) console.info("[bili-one] 已登记 " + disposes.length + " 个可撤销注入（宿主卸载时调用 dispose）"); // 2026-12-04 修复：原在 apply 外层作用域引用局部变量 disposes → ReferenceError 使 bundle load 失败（浏览器 importErrors 抓出）
    }
    return { inject, apply };
  },
});
