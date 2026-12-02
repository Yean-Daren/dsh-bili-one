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
  id: "dsh-bili-one",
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
    ].join("\n");

    const inject = ["slots"];
    const NS = "bili-one";

    async function api(method, path, body) {
      const res = await fetch(API + path, {
        method,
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
        h("input", { type: "checkbox", checked: Boolean(on), disabled: Boolean(disabled), onChange: (e) => onChange(e.target.checked), style: { accentColor: "var(--dsw-alias-brand-primary)", width: 16, height: 16, margin: 0 } }),
        h("span", { style: { fontSize: 12.5 } }, on ? "开" : "关"),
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
    const GROUPS = ["日常", "账号", "运行"];
    const FIELDS = [
      { group: "日常", kind: "switch", path: ["autoEnabled"], label: "到谷时自动刷", hint: "关了就只能手动派轮" },
      { group: "日常", kind: "number", path: ["perDay"], label: "每天最多几轮", hint: "0 = 不自动刷（手动仍然可以）" },
      { group: "日常", kind: "number", path: ["dailyBudget"], label: "每天写操作上限", hint: "发评论/点赞这类写动作的闸门" },
      { group: "日常", kind: "text", path: ["interests"], label: "兴趣方向", hint: "逗号分隔，子代理挑片时优先往这些方向走" },
      { group: "日常", kind: "switch", path: ["autoComment"], label: "允许自动发言", hint: "默认关 —— 发出去的东西由它自己把关，但开关在你手里" },
    ];

    /* ── 谷时段表格：可增删行（主人点名的能力，scroll 只有固定两槽） ── */
    const DEFAULT_WINDOWS = [
      { label: "中午谷时", start: "12:00", end: "14:00", off: false },
      { label: "晚上谷时", start: "18:00", end: "09:00", off: false },
    ];
    function WindowsEditor({ windows, onChange }) {
      const list = Array.isArray(windows) && windows.length ? windows : DEFAULT_WINDOWS;
      const set = (i, key, value) => onChange(list.map((x, j) => (j === i ? { ...x, [key]: value } : x)));
      const add = () => onChange([...list, { label: `时段 ${list.length + 1}`, start: "12:00", end: "14:00", off: false }]);
      const del = (i) => onChange(list.filter((_, j) => j !== i));
      return h(
        "div",
        { className: "bo-sub" },
        list.map((w, i) =>
          h(
            "div",
            { key: i, className: "bo-winrow" },
            h("input", {
              className: "bo-input bo-win-label",
              value: w.label || "",
              placeholder: "时段名",
              onChange: (e) => set(i, "label", e.target.value),
              onBlur: () => onChange(list.map((x, j) => (j === i ? { ...x, label: (x.label || "").trim() || `时段 ${i + 1}` } : x))),
            }),
            h("input", { className: "bo-input bo-win-time", type: "time", value: w.start || "12:00", onChange: (e) => set(i, "start", e.target.value) }),
            h("span", { style: { color: "var(--dsw-alias-label-tertiary)", fontSize: 12 } }, "到"),
            h("input", { className: "bo-input bo-win-time", type: "time", value: w.end || "14:00", onChange: (e) => set(i, "end", e.target.value) }),
            h(Switch, { on: w.off !== true, onChange: (v) => set(i, "off", !v) }),
            h("button", { className: "bo-btn2 bo-btn", style: { height: 26, padding: "0 8px" }, title: "删除这一行", onClick: () => del(i) }, "删"),
          ),
        ),
        h(
          "div",
          { className: "bo-winrow" },
          h("button", { className: "bo-btn2 bo-btn", onClick: add }, "＋ 添加时段"),
          h("span", { className: "bo-hint" }, "跨零点没问题（18:00 到 09:00 这类）；周末全天都算谷时"),
        ),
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
      const pollTimer = useRef(null);

      const load = useCallback(async () => {
        try {
          const c = await api("GET", "/config");
          setCfg(c.config || {});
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
          if (pollTimer.current) clearInterval(pollTimer.current);
          pollTimer.current = setInterval(async () => {
            try {
              const r = await api("POST", "/login/poll", { key });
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
          h("style", { "data-dsh": CSS_TAG }, CSS),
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
        h("style", { "data-dsh": CSS_TAG }, CSS),
        h("h3", { className: "bo-title" }, "刷B站 · 一条鱼"),
        h(
          "p",
          { className: "bo-intro" },
          "扫一次码，剩下的事（挑片、读字幕、看画面、写手账、偶尔发一条）都自己来。",
          "这台机器上原来有三个刷 B站 的插件，这里是它们合起来的那一个 —— 别的入口别再开，会重复操作。",
        ),
        h("div", { className: "bo-badges" }, badges),
        traffic.pausedUntil ? h("div", { className: "bo-err" }, `暂停原因：${traffic.pauseReason || ""}`) : null,

        h("div", { className: "bo-tabs" },
          [["daily", "日常"], ["account", "账号"], ["run", "运行"]].map(([v, label]) =>
            h("button", { key: v, className: "bo-tab", "aria-selected": tab === v ? "true" : "false", onClick: () => setTab(v) }, label))),

        /* ── 日常 ── */
        tab === "daily"
          ? h(
              "div",
              null,
              h(Row, { label: "到谷时自动刷", hint: "只在下面的时段里自己刷；周末全天算谷时。关了就只能手动派轮", control: h(Switch, { on: autoOn, onChange: (v) => { setAutoOn(v); setCfg((c) => ({ ...c, autoEnabled: v })); } }) }),
              autoOn
                ? h(
                    "div",
                    { className: "bo-sub" },
                    h("div", { className: "bo-group", style: { marginTop: 4, fontSize: 12 } }, "谷时段（可增删，支持跨零点）"),
                    h(WindowsEditor, {
                      windows,
                      onChange: (list) => setCfg((c) => ({ ...c, windows: list })),
                    }),
                    h(Row, { label: "每天最多几轮", hint: "0 = 不自动刷（手动仍然可以）", control: fieldControl(FIELDS.find((f) => f.path[0] === "perDay")) }),
                    h(Row, { label: "每天写操作上限", hint: "发评论/点赞这类写动作的闸门", control: fieldControl(FIELDS.find((f) => f.path[0] === "dailyBudget")) }),
                    h(Row, { label: "兴趣方向", hint: "逗号分隔，子代理挑片时优先往这些方向走", control: fieldControl(FIELDS.find((f) => f.path[0] === "interests")) }),
                    h(Row, { label: "允许自动发言", hint: "默认关 —— 发出去的东西由它自己把关，但开关在你手里", control: fieldControl(FIELDS.find((f) => f.path[0] === "autoComment")) }),
                  )
                : null,
              h(
                "div",
                { className: "bo-actions" },
                h("button", { className: "bo-btn", disabled: busy === "save", onClick: save }, busy === "save" ? "保存中…" : "保存"),
                h("button", { className: "bo-btn2 bo-btn", disabled: busy !== "", onClick: load }, "刷新"),
              ),
            )
          : null,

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
              h(
                "div",
                { className: "bo-actions" },
                h("button", { className: "bo-btn", disabled: busy === "run", onClick: doRun }, busy === "run" ? "派出中…" : "派一轮"),
              ),
              h("div", { className: "bo-hint", style: { marginTop: 10 } }, "装完先点「扫码登录」（账号页），再回来「派一轮」：搜到 → 读字幕 → 抽一张分镜 → 写手账，四段都通了才算真能用。"),
              st.lastTopBvid ? h("div", { className: "bo-hint" }, `上一个看完的：${st.lastTopBvid}`) : null,
            )
          : null,

        msg ? h("div", { className: "bo-ok" }, msg) : null,
        err ? h("div", { className: "bo-err" }, err) : null,
      );
    }

    /* ── 「刷过的视频」历史栏目（吸收自 bili-scroll conversation.view，v0.2.2 找回） ──
       v0.3.0：样式 token 换成实证存在的变量（旧版用了不存在的 --dsw-alias-border /
       --dsw-alias-text —— 正是 scroll 2026-10-21 记过的翻车案例）。 */
    function WatchTab() {
      const [rows, setRows] = useState(null);
      const [err, setErr] = useState("");
      const [nonce, setNonce] = useState(0);
      useEffect(() => {
        let alive = true;
        fetch("/api/bili-one/history")
          .then((r) => r.json())
          .then((d) => {
            if (!alive) return;
            if (d && d.ok) setRows(d.list || []);
            else setErr((d && d.why) || "读取失败");
          })
          .catch((e) => alive && setErr(String(e)));
        return () => {
          alive = false;
        };
      }, [nonce]);
      const style = {
        wrap: { padding: "12px 16px", overflowY: "auto", height: "100%", boxSizing: "border-box" },
        item: { padding: "8px 10px", borderBottom: ".5px solid var(--dsw-alias-border-l2)", display: "flex", gap: 8, alignItems: "baseline" },
        t: { color: "var(--dsw-alias-label-primary)", fontSize: 13, textDecoration: "none" },
        m: { color: "var(--dsw-alias-label-tertiary)", fontSize: 12, whiteSpace: "nowrap" },
        err: { color: "var(--dsw-alias-label-tertiary)", fontSize: 13 },
      };
      if (err)
        return h("div", { style: style.err }, "历史读取：", err, " ", h("button", { className: "bo-btn2 bo-btn", style: { height: 26 }, onClick: () => setNonce((n) => n + 1) }, "重试"));
      if (rows === null) return h("div", { style: style.err }, "加载中…");
      if (!rows.length) return h("div", { style: style.err }, "暂无观看历史（需要先扫码登录并看几个视频）");
      return h(
        "div",
        { style: style.wrap },
        h("button", { className: "bo-btn2 bo-btn", style: { height: 26, marginBottom: 8 }, onClick: () => setNonce((n) => n + 1) }, "刷新"),
        rows.map((it, i) =>
          h(
            "div",
            { key: i, style: style.item },
            h("a", { href: it.uri, target: "_blank", rel: "noreferrer", style: style.t }, it.title || "(无标题)"),
            h("span", { style: style.m }, it.author || ""),
            h("span", { style: style.m }, it.seen || ""),
          ),
        ),
      );
    }

    function apply(ctx) {
      try {
        ctx.slots.inject(
          "settings.section",
          () =>
            ctx.slots.register(
              { name: "settings.section", id: NS, order: 7, label: () => "刷B站" },
              () => h(BiliOneSection),
            ),
        );
      } catch (e) {
        console.error("[bili-one] settings.section 注入失败（重复注入保护）:", e && e.message);
      }
      try {
        ctx.slots.inject("conversation.view", () => {
          if (ctx.slots.has && ctx.slots.has("bili-one-watched")) return [];
          return ctx.slots.register({ name: "conversation.view", id: "bili-one-watched", order: 40, label: () => "刷过的视频" }, () => h(WatchTab));
        });
      } catch (e) {
        console.error("[bili-one] conversation.view 注入失败:", e && e.message);
      }
    }

    return { inject, apply };
  },
});
