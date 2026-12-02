/**
 * @yean/dsh-bili-one —— 客户端半边：「设置」里的 **刷B站** 一节
 * ============================================================================
 * 结构照 bili-whale 那套（同类东西保持一致，人不用学第二遍）：
 *   · 字段清单 FIELDS 是**唯一真相**，加字段只改这个数组 —— 渲染全是数据驱动的
 *   · 保存时提交**整份配置**（load 回来原样改几个键），未显示的字段不会被抹掉
 *   · section 与宿主半边读的是**同一份配置**（`/api/bili-one/config`），不存在两套设置
 *
 * 与 whale 那页的区别：
 *   · 多了「看画面」一组（yt-dlp / ffmpeg / 抽帧张数），因为这套包自带三个 exe
 *   · 登录直接给二维码图（宿主 /login/start 返回 dataURL），不用另开窗口
 *   · 状态区把 traffic（写闸门）和 tick 一起显示 —— 出问题时先看这里
 * ============================================================================
 */
window.__ModuleLoader__.load({
  id: "@yean/dsh-bili-one",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const { createElement: h, useCallback, useEffect, useState, useRef } = React;

    const API = "/api/bili-one";
    const CSS_TAG = "dsh-bili-one/section.css";
    const CSS = [
      ".bo{max-width:780px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:6px}",
      ".bo-title{margin:0;font-size:16px;font-weight:500;line-height:24px}",
      ".bo-intro{color:var(--dsw-alias-label-tertiary);margin:0 0 4px;font-size:13px;line-height:20px}",
      ".bo-group{margin-top:16px;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-secondary)}",
      ".bo-rows{display:flex;flex-direction:column}",
      ".bo-row{display:flex;justify-content:space-between;align-items:flex-start;gap:10px 20px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap}",
      ".bo-row:last-child{border-bottom:none}",
      ".bo-row>div:first-child{flex:1;min-width:200px}",
      ".bo-label{font-size:13px;line-height:19px}",
      ".bo-hint{color:var(--dsw-alias-label-tertiary);margin-top:3px;font-size:11.5px;line-height:17px}",
      ".bo-input,.bo-select{background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-primary);font-size:12.5px;height:28px;padding:0 8px;min-width:180px;outline:none}",
      // 下拉：原生弹层默认走系统浅色底，页面是深色 → 选项字几乎看不见。
      // color-scheme 让弹层跟着深色走，option 再显式给背景/文字色兜底。
      ".bo-select{color-scheme:dark}",
      ".bo-select option{background-color:var(--dsw-alias-surface-container,rgba(127,127,127,.16));color:var(--dsw-alias-label-primary)}",
      ".bo-input:focus-visible,.bo-select:focus-visible{border-color:var(--dsw-alias-brand-primary)}",
      ".bo-input.bo-wide{min-width:300px}",
      ".bo-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2)}",
      ".bo-btn{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);border:none;border-radius:6px;font-size:12.5px;height:30px;padding:0 12px;cursor:pointer}",
      ".bo-btn:disabled{opacity:.5;cursor:default}",
      ".bo-btn2{background:transparent;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}",
      ".bo-out{white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);background:rgba(127,127,127,.08);border-radius:8px;padding:10px 12px;max-height:260px;overflow:auto;margin-top:10px}",
      ".bo-err{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;margin-top:8px;white-space:pre-line}",
      ".bo-ok{color:var(--dsw-alias-state-success-primary,#3fb950);font-size:12px;line-height:18px;margin-top:8px;white-space:pre-line}",
      ".bo-qr{display:flex;gap:14px;align-items:flex-start;margin-top:10px;flex-wrap:wrap}",
      ".bo-qr img{width:180px;height:180px;border-radius:8px;background:#fff;padding:6px}",
      ".bo-qr div{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);max-width:340px}",
      ".bo-badge{display:inline-block;font-size:11px;line-height:16px;padding:1px 7px;border-radius:999px;background:rgba(127,127,127,.14);color:var(--dsw-alias-label-secondary);margin-left:6px}",
      ".bo-switch{display:inline-flex;align-items:center;gap:6px;font-size:12.5px}",
    ].join("");

    // ── 唯一真相：字段清单 ────────────────────────────────────────────────
    // kind: text | number | list | switch | select
    const FIELDS = [
      { group: "总开关", path: ["enabled"], label: "启用刷站", hint: "关掉之后连调度器都不跑；工具还能手动用", kind: "switch" },
      { group: "总开关", path: ["autoMode"], label: "什么时候自动跑", hint: "manual=只手动喊；valley=谷时（周末整天 / 中午 12–14、晚 18–次日9）；always=全天", kind: "select", options: [["manual", "只手动"], ["valley", "谷时"], ["always", "全天"]] },
      { group: "总开关", path: ["perDay"], label: "每天最多刷几轮", hint: "1–50；到数就停，不开天窗", kind: "number" },
      { group: "总开关", path: ["perScan"], label: "一轮挑几条", hint: "交给子代理的目标数量，1–20", kind: "number" },
      { group: "总开关", path: ["gapMin"], label: "两轮之间间隔（分钟）", hint: "5–720；防止连着刷", kind: "number" },
      { group: "总开关", path: ["noon"], label: "中午窗口", hint: "开关；时间下面自定义", kind: "switch" },
      { group: "总开关", path: ["noonWindow"], label: "中午窗口时间", hint: "HH:mm-HH:mm，默认 12:00-14:00", kind: "text" },
      { group: "总开关", path: ["night"], label: "晚上窗口", hint: "开关；时间下面自定义（跨零点也算）", kind: "switch" },
      { group: "总开关", path: ["nightWindow"], label: "晚上窗口时间", hint: "HH:mm-HH:mm，默认 18:00-09:00（结束早于开始=跨午夜）", kind: "text" },
      { group: "总开关", path: ["activeAccount"], label: "用哪个账号", hint: "留空=默认 bili_credential.json；填 credentials/ 下的文件名（不含 .json），改完重启生效。多账号=各自扫码登录后自动归档在那里", kind: "text" },

      { group: "挑片门槛", path: ["minViews"], label: "最少播放量", hint: "0=不限；低于这个数不进候选", kind: "number" },
      { group: "挑片门槛", path: ["minAgeDays"], label: "至少发布几天", hint: "0=不限；用来避开刚发的纯广告", kind: "number" },

      { group: "看画面", path: ["watchFrames"], label: "抽帧张数", hint: "1–48；8 帧≈1 张图，12 帧常出 2 张。越多越贵", kind: "number" },
      { group: "看画面", path: ["watchDetail"], label: "单格文字量", hint: "low=60 字 / med=120 / high=400（high 会做硬字幕 OCR）", kind: "select", options: [["low", "少"], ["med", "中"], ["high", "多"]] },
      { group: "看画面", path: ["ytdlpPath"], label: "yt-dlp 路径", hint: "留空=用包自带 tools/yt-dlp/yt-dlp.exe，找不到再翻 ~/.dsh/bin 与 PATH", kind: "text", wide: true },
      { group: "看画面", path: ["maxMediaSeconds"], label: "看片时长上限（秒）", hint: "0=不限；超过就只看前 N 秒，省时间也省上下文", kind: "number" },
      { group: "看画面", path: ["maxReadTokens"], label: "单条最多读多少字", hint: "字幕+弹幕+评论合计的字数上限，默认 600000（跟 humanism 一致）", kind: "number" },

      { group: "发言", path: ["autoComment"], label: "刷到后自动评论", hint: "关着的时候 bili_reply 会被拦（本人当场喊发可以带 force）", kind: "switch" },
      { group: "发言", path: ["mentionName"], label: "评论里 @ 谁", hint: "自己发新评论时正文末尾要带 @；楼中楼不用", kind: "text" },
      { group: "发言", path: ["commentPerRound"], label: "每轮评论上限", hint: "0–10", kind: "number" },
      { group: "发言", path: ["tripleMode"], label: "三连模式", hint: "off / like / coin / fav / like_fav / triple", kind: "select", options: [["off", "不点"], ["like", "只点赞"], ["coin", "只投币"], ["fav", "只收藏"], ["like_fav", "赞+藏"], ["triple", "一键三连"]] },
      { group: "发言", path: ["tripleCoin"], label: "投几枚币", hint: "1 或 2；会真花账号里的硬币", kind: "number" },
      { group: "发言", path: ["dmMode"], label: "私信投递", hint: "off=不发 / only=只私信 / both=评论+私信", kind: "select", options: [["off", "不发"], ["only", "只私信"], ["both", "评论+私信"]] },
      { group: "发言", path: ["dmUid"], label: "私信发给谁", hint: "对方 UID；空着就只能手动传 uid", kind: "number" },
      { group: "发言", path: ["dynamicOn"], label: "允许发公开动态", hint: "公开可见！关着时 bili_send_dynamic 会被拦", kind: "switch" },
      { group: "发言", path: ["dynamicPerDay"], label: "动态日额度", hint: "1–10；这道 force 也绕不过", kind: "number" },
      { group: "发言", path: ["dynamicGapMin"], label: "动态间隔（分钟）", hint: "15–1440", kind: "number" },
      { group: "写回开关", path: ["enableLikeWrites"], label: "允许自动点赞", hint: "从 humanism 吸收。关着时 bili_triple 的点赞只能本人当场喊、带 force", kind: "switch" },
      { group: "写回开关", path: ["enableFavoriteWrites"], label: "允许自动收藏", hint: "关着时收藏同样只能带 force 手动发", kind: "switch" },
      { group: "写回开关", path: ["enableCoinWrites"], label: "允许自动投币", hint: "会真花账号里的硬币；默认关", kind: "switch" },

      { group: "记性层", path: ["diaryOn"], label: "看片手账", hint: "每天最多 2 篇（上海时区）—— 硬闸，凑数会把记录变成废纸", kind: "switch" },
      { group: "记性层", path: ["diaryPrivateOn"], label: "私密手账", hint: "只自己看，不进注入", kind: "switch" },
      { group: "记性层", path: ["memoryOn"], label: "记忆/人格札记", hint: "手账沉淀成「这个人在意什么」；关掉只是不再新增", kind: "switch" },
      { group: "记性层", path: ["memoryRefreshMin"], label: "记忆刷新间隔（分钟）", hint: "30–1440", kind: "number" },

      { group: "巡查与收件", path: ["watchOn"], label: "看片巡查", hint: "刷到值得的片子就自己看一遍（抽帧+字幕），再决定说不说话", kind: "switch" },
      { group: "巡查与收件", path: ["watchDm"], label: "私信巡查", hint: "连私信一起看", kind: "switch" },
      { group: "巡查与收件", path: ["watchAt"], label: "@ 我时也看", hint: "被点名就更要认真看", kind: "switch" },
      { group: "巡查与收件", path: ["watchInterval"], label: "巡查间隔（分钟）", hint: "5–720", kind: "number" },
      { group: "巡查与收件", path: ["inboxOn"], label: "收件箱", hint: "回复/点赞/@ 一起收", kind: "switch" },
      { group: "巡查与收件", path: ["inboxOnceOnly"], label: "同一个人只提醒一次", hint: "省得同一个人反复占屏", kind: "switch" },
      { group: "巡查与收件", path: ["inboxMaxRemind"], label: "最多提醒几个", hint: "1–20", kind: "number" },
      { group: "巡查与收件", path: ["inboxPerDay"], label: "每天收几轮", hint: "1–24", kind: "number" },

      { group: "分享与汇报", path: ["humanityOn"], label: "像人一样", hint: "关掉就只剩机械转发", kind: "switch" },
      { group: "分享与汇报", path: ["shareOn"], label: "主动分享", hint: "看到好东西会拿出来说", kind: "switch" },
      { group: "分享与汇报", path: ["shareTimes"], label: "分享时段", hint: "逗号分隔的整点，如 09,13,21", kind: "text", wide: true },
      { group: "分享与汇报", path: ["shareGroups"], label: "分享到哪些群", hint: "逗号分隔的群号；留空=只发动态", kind: "list", wide: true },
      { group: "分享与汇报", path: ["reportLevel"], label: "汇报详细度", hint: "full=全说 / brief=只说结论 / off=不说", kind: "select", options: [["full", "全说"], ["brief", "只说结论"], ["off", "不说"]] },
      { group: "分享与汇报", path: ["notifyType"], label: "通知方式", hint: "off=不发 / stdout=写日志 / file=落 notify.log / webhook=发地址 / command=跑命令", kind: "select", options: [["off", "不发"], ["stdout", "写日志"], ["file", "落文件"], ["webhook", "发地址"], ["command", "跑命令"]] },
      { group: "分享与汇报", path: ["notifyUrl"], label: "通知地址", hint: "webhook 用，POST 一个 JSON 过去（{text, level, ts}）", kind: "text", wide: true },
      { group: "分享与汇报", path: ["notifyCmd"], label: "通知命令", hint: "正文从 stdin 进去；写 {text} 就原地替换。例：curl -d {text} http://…", kind: "text", wide: true },

      { group: "子代理", path: ["subProvider"], label: "用哪个 provider", hint: "留空=自动取第一个", kind: "text" },
      { group: "子代理", path: ["subModel"], label: "子代理模型", hint: "留空=跟宿主一致", kind: "text" },

      { group: "本地环境", path: ["ownerName"], label: "怎么叫你", hint: "写进提示词里，别写网名", kind: "text" },
      { group: "本地环境", path: ["pythonPath"], label: "Python 路径", hint: "留空=数据目录 .venv → 系统 python", kind: "text", wide: true },
      { group: "本地环境", path: ["dataDir"], label: "数据目录", hint: "留空=~/.dsh/bili-one。改了要把凭证与 mcp_server.py 一起搬过去", kind: "text", wide: true },
    ];

    const GROUPS = [];
    for (const f of FIELDS) if (!GROUPS.includes(f.group)) GROUPS.push(f.group);

    function getPath(obj, path) {
      let cur = obj;
      for (const k of path) {
        if (cur == null) return undefined;
        cur = cur[k];
      }
      return cur;
    }

    function setPath(obj, path, value) {
      const next = Array.isArray(obj) ? obj.slice() : { ...obj };
      let cur = next;
      for (let i = 0; i < path.length - 1; i++) {
        const k = path[i];
        cur[k] = Array.isArray(cur[k]) ? cur[k].slice() : { ...(cur[k] || {}) };
        cur = cur[k];
      }
      cur[path[path.length - 1]] = value;
      return next;
    }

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
        throw new Error((data && (data.error || data.why)) || `${method} ${path} 失败（HTTP ${res.status}）`);
      }
      return data;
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
      const [port, setPort] = useState({ sessdata: "", bili_jct: "", buvid3: "", dedeuserid: "" });
      const [direction, setDirection] = useState("");
      const pollTimer = useRef(null);

      const load = useCallback(async () => {
        try {
          const c = await api("GET", "/config");
          setCfg(c.config || {});
          setDefaults(c.defaults || {});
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

      // 二维码轮询：on 了就一直转，成功后自己停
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
        return h("div", { className: "bo" }, h("p", { className: "bo-intro" }, err || "读配置中…"), err ? h("div", { className: "bo-err" }, err) : null);
      }

      const rows = [];
      for (const group of GROUPS) {
        rows.push(h("div", { key: "g-" + group, className: "bo-group" }, group));
        const inner = [];
        for (const f of FIELDS.filter((x) => x.group === group)) {
          const key = f.path.join(".");
          const value = getPath(cfg, f.path);
          const def = getPath(defaults, f.path);
          let control = null;
          if (f.kind === "switch") {
            control = h(
              "label",
              { className: "bo-switch" },
              h("input", {
                type: "checkbox",
                checked: Boolean(value),
                onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.checked)),
              }),
              h("span", null, value ? "开" : "关"),
            );
          } else if (f.kind === "select") {
            control = h(
              "select",
              {
                className: "bo-select",
                value: String(value ?? ""),
                onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
              },
              f.options.map(([v, text]) => h("option", { key: v, value: v }, text)),
            );
          } else if (f.kind === "number") {
            control = h("input", {
              className: "bo-input",
              type: "number",
              value: Number.isFinite(value) ? value : "",
              onChange: (e) => {
                const raw = e.target.value;
                setCfg((c) => setPath(c, f.path, raw === "" ? 0 : Number(raw)));
              },
            });
          } else if (f.kind === "list") {
            // 数组字段：界面上用一个输入框，逗号分隔。
            control = h("input", {
              className: "bo-input" + (f.wide ? " bo-wide" : ""),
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
          } else {
            control = h("input", {
              className: "bo-input" + (f.wide ? " bo-wide" : ""),
              type: "text",
              value: value == null ? "" : String(value),
              placeholder: def == null ? "" : `默认：${def}`,
              onChange: (e) => setCfg((c) => setPath(c, f.path, e.target.value)),
            });
          }
          inner.push(
            h(
              "div",
              { key, className: "bo-row" },
              h("div", null, h("div", { className: "bo-label" }, f.label), f.hint ? h("div", { className: "bo-hint" }, f.hint) : null),
              control,
            ),
          );
        }
        rows.push(h("div", { key: "r-" + group, className: "bo-rows" }, inner));
      }

      const st = status || {};
      const traffic = st.traffic || {};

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

        // 状态条
        h(
          "div",
          { className: "bo-out" },
          [
            `今天 ${st.today || "-"}：已刷 ${st.count ?? 0}/${st.perDay ?? "-"} 轮`,
            `调度：${st.tickAlive ? "在跑" : "没跑（插件没激活或 enabled=off）"}`,
            `登录：${st.loggedIn ? "已登录" : "未登录"}`,
            `写闸门：日 ${traffic.writeDay ?? 0}/${traffic.writeDaily ?? "-"} 次，小时 ${traffic.writeHour ?? 0}/${traffic.writeHourly ?? "-"} 次`,
            traffic.pausedUntil ? `⚠️ 暂停到 ${new Date(traffic.pausedUntil).toLocaleString("zh-CN", { hour12: false })}：${traffic.pauseReason || ""}` : null,
            st.lastRunAt ? `上次：${new Date(st.lastRunAt).toLocaleString("zh-CN", { hour12: false })} ${st.lastTopBvid || ""}` : "上次：还没跑过",
          ]
            .filter(Boolean)
            .join("\n"),
        ),

        ...rows,

        h(
          "div",
          { className: "bo-actions" },
          h("button", { className: "bo-btn", disabled: busy === "save", onClick: save }, busy === "save" ? "保存中…" : "保存"),
          h("button", { className: "bo-btn bo-btn2", disabled: busy === "login", onClick: doLogin }, busy === "login" ? "出码中…" : "扫码登录"),
          h("button", { className: "bo-btn bo-btn2", disabled: busy !== "", onClick: load }, "刷新"),
        ),

        qr
          ? h(
              "div",
              { className: "bo-qr" },
              qr.image ? h("img", { src: qr.image, alt: "扫码登录" }) : null,
              h(
                "div",
                null,
                "手机 B站 → 我的 → 扫一扫。约 180 秒有效，手机上确认时选「记住我」。",
                qr.url ? h("div", { style: { marginTop: 6, wordBreak: "break-all" } }, qr.url) : null,
              ),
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
            h(
              "div",
              { key: k, className: "bo-row" },
              h("div", null, h("div", { className: "bo-label" }, label), h("div", { className: "bo-hint" }, hint)),
              h("input", {
                className: "bo-input bo-wide",
                type: "password",
                value: cookie[k],
                onChange: (e) => setCookie((c) => ({ ...c, [k]: e.target.value })),
              }),
            ),
          ),
        ),
        h(
          "div",
          { className: "bo-actions" },
          h("button", { className: "bo-btn bo-btn2", disabled: busy !== "" || !cookie.sessdata, onClick: doCookie }, busy === "cookie" ? "验证中…" : "存这条 cookie"),
        ),

        h("div", { className: "bo-group" }, "现在就刷一轮"),
        h(
          "div",
          { className: "bo-rows" },
          h(
            "div",
            { className: "bo-row" },
            h("div", null, h("div", { className: "bo-label" }, "方向"), h("div", { className: "bo-hint" }, "留空=让子代理自己挑；点名某个主题就往那边刷")),
            h("input", {
              className: "bo-input bo-wide",
              type: "text",
              value: direction,
              placeholder: "例如：DSH 插件 / 鬼畜 / 猫咪",
              onChange: (e) => setDirection(e.target.value),
            }),
          ),
        ),
        h(
          "div",
          { className: "bo-actions" },
          h("button", { className: "bo-btn", disabled: busy === "run", onClick: doRun }, busy === "run" ? "派出中…" : "派一轮"),
        ),

        msg ? h("div", { className: "bo-ok" }, msg) : null,
        err ? h("div", { className: "bo-err" }, err) : null,
        h("div", { className: "bo-hint", style: { marginTop: 10 } }, "装完先点「扫码登录」，再点「派一轮」：搜到 → 读字幕 → 抽一张分镜 → 写手账，四段都通了才算真能用。"),
      );
    }

    const inject = ["slots"];
    const NS = "bili-one";
    const NAMES = { nav: "刷B站" };

    // 「刷过的视频」历史栏目（吸收自 bili-scroll conversation.view，v0.2.2 找回——零静默丢弃纪律）
    function WatchTab() {
      const [rows, setRows] = React.useState(null);
      const [err, setErr] = React.useState("");
      const [nonce, setNonce] = React.useState(0);
      React.useEffect(() => {
        let alive = true;
        fetch("/api/bili-one/history")
          .then((r) => r.json())
          .then((d) => {
            if (!alive) return;
            if (d && d.ok) setRows(d.list || []);
            else setErr((d && d.why) || "读取失败");
          })
          .catch((e) => alive && setErr(String(e)));
        return () => { alive = false; };
      }, [nonce]);
      const style = {
        wrap: { padding: "12px 16px", overflowY: "auto", height: "100%", boxSizing: "border-box" },
        item: { padding: "8px 10px", borderBottom: "1px solid var(--dsw-alias-border, #333)", display: "flex", gap: 8, alignItems: "baseline" },
        t: { color: "var(--dsw-alias-text, #ddd)", fontSize: 13, textDecoration: "none" },
        m: { color: "var(--dsw-alias-text-muted, #888)", fontSize: 12, whiteSpace: "nowrap" },
        err: { color: "var(--dsw-alias-text-muted, #888)", fontSize: 13 },
      };
      if (err) return h("div", { style: style.err }, "历史读取：", err, " ", h("button", { onClick: () => setNonce((n) => n + 1), style: { marginLeft: 8 } }, "重试"));
      if (rows === null) return h("div", { style: style.err }, "加载中…");
      if (!rows.length) return h("div", { style: style.err }, "暂无观看历史（需要先扫码登录并看几个视频）");
      return h(
        "div",
        { style: style.wrap },
        h("button", { onClick: () => setNonce((n) => n + 1), style: { marginBottom: 8 } }, "刷新"),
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
      // 只注册一节；样式跟组件一起渲染（不赌宿主的 style 槽位名，少一个失败点）
      ctx.effect(
        () =>
          ctx.slots.inject(
            "settings.section",
            () => ctx.slots.register({ name: "settings.section", id: NS, order: 7, label: () => NAMES.nav }, BiliOneSection),
            "bili-one: settings section",
          ),
        "bili-one: settings section",
      );
      // 「刷过的视频」上栏 tab（scope: session——只在本会话显示；slot 没就绪时 inject 回调会在槽位出现后再触发）
      ctx.effect(
        () =>
          ctx.slots.inject("conversation.view", () => {
            try {
              return ctx.slots.register(
                { name: "conversation.view", id: "bili-watched", order: 20, label: "刷过的视频", scope: "session" },
                WatchTab,
              );
            } catch (e) {
              return null;
            }
          }, "bili-one: watched view"),
        "bili-one: watched view",
      );
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.BiliOneSection = BiliOneSection;
    exports.FIELDS = FIELDS;
    return module.exports;
  },
});
