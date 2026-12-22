# dsh-bili-one

> ⚠️ **方向纠正（2026-12-22，主人原话）**：bili-one 的用途是**心跳、xp 等后台参数设置**，尊重 AI 的意志——不暴露主页、视频，仅做账号查询；B 站本身在网页就能看，把用户引到 harness 插件里刷热门、看小窗、看首页都不再推进。dsh-bili-one 的工作本质是 **AI 本身**，其余（UI 面板、四 tab、小窗、页面施工）只是此前提出的条件，现已作废，仅作历史留档。
> 本文件里的 **前端页面 / 面板 / 四 tab / 小窗 / 详情屏 / 设置页 UI / 刷热门 / 首页推荐** 施工方向自此**不再推进**；已合并的 UI 提交保留不删，但不再列为目标。


一个 DSH 插件：把 B 站这件事收成**一个工具面**。扫码登录、刷首页、看视频、搜东西、发评论、看画面、做画像，全走同一个门面 `bili`。

它合并了 `dsh-bili-subagent` / `dsh-bili-whale` / `dsh-bili-humanism` / `surfcore` 的 B 站能力，只留一份凭证、一个调度器、一个页面。

---

## 它解决什么

原来四个包各自登录、各自持凭证、各自排任务，副作用是同一个账号被四个调度器抢。现在：

- **一份凭证**：`<数据目录>/credentials.json`，四个包共用
- **一个调度器**：自动刷按谷时执行、带限流表；**手动 op 立即执行、不排队**，`ok:true` 就是动作已经做完，不是「已入队」；写操作可幂等重放
- **一个页面**：设置页只有一处
- **一个门面**：模型只看见 `bili` 一个工具，op 分八栏（看 / 榜 / 信 / 播 / 发 / 记 / 跑 / 账号）

---

## 安装

### 方式一：装进 DSH（推荐）

把本包当作 DSH 插件装进某个 profile：

```
dsh plugin --profile <profile 名> add <本目录的绝对路径>
```

DSH 的 `engines` 要求：

```
dsh  >= 0.2.1-rc.2
node >= 22
```

装完重启 DSH，工具列表里会出现 `bili`。

> **源码目录 ≠ 生效副本。** DSH 装的是 profile 里那份，通常是软链（Windows 是 junction）：
> - Linux / macOS：`~/.dsh/profiles/<profile>/node_modules/@yean/dsh-bili-one`
> - Windows：`%USERPROFILE%\.dsh\profiles\<profile>\node_modules\@yean\dsh-bili-one`
>
> 改代码要改**软链指向的真目录**，改源码目录不会自动生效。跑之前先确认到底在跑哪份（`os.homedir()` 展开，别手打 `~`，Windows 的 Node 不认）：
>
> ```bash
> node -e "console.log(require('fs').realpathSync(require('os').homedir()+'/.dsh/profiles/<profile>/node_modules/@yean/dsh-bili-one'))"
> ```

### 方式二：手动放

把整个目录放到 DSH 的插件目录下，重启。`index.js` 是入口，`cordis.patch.yml` 负责挂载。

> 这一节只覆盖「包在本地、DSH 能加载」的情形。若要发布到 npm，`files` 字段已限定只带 `index.js / client.js / box / lib / scripts / vendor / tools / locale / icon.svg / cordis.patch.yml / README.md / LICENSE`。

---

## 首次跑

```
bili({ op: "setup" })                          // 铺 Python 侧（拷 mcp_server.py + 建 venv + pip install），第一次要等几分钟
bili({ op: "login_start" })                     // 扫码登录，返回二维码 + 一个 key
bili({ op: "login_poll", key: "<上一步的 key>" })  // 还没扫回 waiting，扫了回 scanned / ok，过期回 expired
```

扫码后凭证落在数据目录，之后不用再登。

登录走 Node 侧直连 B 站，**不经过下面那 29 个 MCP 工具**（白名单里排掉的 `bili_login` / `bili_login_check` 对登录没有影响）。二维码约 180 秒有效，回 `expired` 就重新 `login_start`。查当前身份：`bili({ op: "whoami" })`。

> `setup` 只有 `force`（强制重装）一个参数，没有「只体检」的开关——调一次就是真装。装完看返回里的 `selfCheck`（`ok` 或最近 800 字符报错）。
> `login_poll` 要传 `login_start` 给的 `key`，且是在结果变成 `ok` 之前**反复调**（不用间隔，B 站侧有自己的状态），`ok` 后凭证自动落盘。

**Python 侧是必须的**。B 站 API 由 `vendor/bilibili-mcp/mcp_server.py` 提供（29 个 MCP 工具），Node 侧只是门面。

> 那 29 个是**内部**工具，模型侧永远只看到 `bili` 一个，它们不会出现在工具列表里。白名单在 `lib/mcp.mjs`：34 个定义里排掉 5 个危险动作（`bili_upload_video` / `bili_upload_video_multi` / `bili_send_opus` / `bili_login` / `bili_login_check`），34 − 5 = 29。

`setup` 会：

1. 从包内 `vendor/bilibili-mcp` 拷 `mcp_server.py` / `requirements.txt` 到数据目录
2. 用 `python -m venv` 建虚拟环境
3. `pip install -r requirements.txt`
4. 自检 `import mcp, bilibili_api`

失败时会返回 `hint` 和 `<数据目录>/install.log`，照着看。

---

## 怎么用

只有一个工具：

```
bili({ op: "..." , ...参数 })
```

### 不知道有哪些 op？

```
bili({ op: "help" })
```

返回全量说明书（实测约 6.5K 字符 / 76 个 op，随 op 增多而变长）。抽屉共八栏，每栏都有东西。只看一类：

```
bili({ op: "help", drawer: "看" })
```

**不知道词怎么对**：先看这张表。24 行换一张 `help`，值。

| 栏 | 干什么 | op |
|---|---|---|
| **看** 19 | 围绕一个视频/一个人，不写任何东西 | `debrief` `search` `subtitle` `comments` `audio` `thread` `danmaku` `watch` `cover` `zones` `uservideos` `favlists` `favcontent` `history` `source` `crawl` `asr` `ocr` `feedback_state` |
| **榜** 5 | 站级榜单和推荐流，不用给 BV 号 | `hot` `recommend` `buzzwords` `weekly` `rank` |
| **信** 5 | 别人对你做的事：未读、私信、回复、@ | `inbox` `dms` `dmlog` `replies` `atme` |
| **播** 19 | 直播间：发弹幕（写，双闸）+ 看状态/弹幕快照 | `live` `live_status` `live_history` `live_info` `live_feed` `live_send` `live_log` `live_allow` `live_request` `live_watching` `live_watch_start` `live_watch_status` `live_watch_stop` `live_audio_start` `live_audio_stop` `live_audio_status` `live_transcript` `highlights` `live_asr_probe` |
| **发** 10 | 会真的发出去，有闸 | `reply` `reply_draft` `del` `triple` `favorite` `fav_create` `send_message` `send_dynamic` `check` `feedback` |
| **记** 6 | 留下痕迹：手账 / 记忆 / 人格 | `note` `journal` `memory` `persona` `import` `candidates` |
| **跑** 4 | 让调度器动起来 | `scan` `quota` `notify` `upload` |
| **账号** 9 | 登录、状态、设置 | `whoami` `status` `login_start` `login_poll` `setup` `config` `asr_ready` `ocr_ready` `live_doctor` |

几条最常被问的，直接给答案：
- **看热榜** → `hot`；**看推荐流** → `recommend`；**看分区排行** → `rank`（要 `zone` 和 `type`）
- **看某个 UP 主投过什么** → `uservideos`，参数是 **`uid`**（数字 UID，不是名字；写成 `mid` 也认，同一个东西）
- **手上有 BV、想知道是谁的** → `debrief` 或 `source` 的返回里有 `owner.mid`，拿它去喂 `uservideos`
- **一条视频全部的** → `debrief`（概要 + 字幕 + 弹幕热区 + 热评，一次拿全）

**打错 op 也会救你**：任何未知 op 会返回 `search` —— 按关键词在 op 表里模糊匹配，把你需要的那个名字找出来。

> 给「没有任何上下文」的模型：不要凭想象猜 op 名。先 `op:"help"` 看目录，或者随便写一个词让它回 `search`。

### 结果长什么样

一律：

```json
{ "ok": true,  "data": { ... } }
{ "ok": false, "why": "人话原因", "hint": "下一步怎么办" }
```

失败不抛异常，靠 `ok` 判断。

全部写操作（评论、删除、三连、收藏夹、私信、动态、直播操作，共 14 个工具）支持幂等：传 `"requestId": "任意稳定字符串"`，同一个键 24 小时内重复调用直接返回首次结果、不会重复发。不传也会自动用「op + 参数哈希」兜底，所以重试是安全的。

### 常见任务：发一条评论

op 名是 **`reply`**（不是 `comment`）：

```
bili({
  op: "reply",
  bvid: "BV1xx411c7mD",          // 视频 BV 号
  text: "这条说得对",              // 正文，纯文本
  reason: "主人让我在这个视频下回一句",  // 必填：为什么发这条，缺了直接拒
  force: true                     // 设置页「自动评论」关着时必须带
})
```

- **`reason` 必填**，发完会自动写一条 `note`（查：`bili({op:"note"})`）。`bili_note` 是内部工具名，op 里用 `note`。
- **发新评论**（不带 `rpid`）：正文默认不需要 @。只有你**想在正文里点某个人**时才自己写 `@名字` —— B 站不会替你加。
- **回复别人**（带 `rpid`）：正文里**不要手打 @**，B 站会自己加「回复 @某某」。楼中楼再带 `root`（楼层根评论 id）。
- 其他常用：`comments` 读评论区、`debrief` 一条龙看懂一条视频（概要+字幕+弹幕热区+热评）、`search` 搜东西、`uservideos` 看某人投过什么、`source` 按 id 查源、`thread` 看楼中楼。
- 查状态：`whoami` 看登录身份；`config` 读设置（含 `autoComment` 开关，决定要不要带 `force`）。
- 手动 op 全部同步：`reply` 返回 `ok:true` 就是已经发出去了。
- **拿不准就先存草稿**（`dryRun:true`，一个字都不发出去）：

```
bili({ op: "reply", bvid: "...", text: "...", reason: "...", dryRun: true })
// → { ok:true, dryRun:true, draftId:"dxxx" }   什么都没发

bili({ op: "reply_draft", action: "list" })              // 看还攒着哪些没发
bili({ op: "reply", draftId: "dxxx", reason: "..." })    // 发出去的就是审过的那份
bili({ op: "reply_draft", action: "drop", draftId: "dxxx", reason: "语气不对" })  // 弃掉也留痕
```

草稿只在本机数据目录（`reply-drafts.json`），最多留 200 条、超了淘汰最旧的。`dryRun` 也会跑**情绪证据链**：正文里有「我觉得/好看/离谱」这类判断却没给引文，存草稿时就会告诉你缺什么。

---

## 数据目录与配置

默认 `~/.dsh/bili-one`，可用环境变量覆盖：

```
BILI_ONE_HOME=D:\somewhere\bili-one
```

里面放：`credentials.json`（凭证）、`.venv`（Python 环境）、`mcp_server.py`、`state/`（调度与限流状态）、`install.log`。

**限流状态目录不可写时，写操作会直接拒绝执行** —— 因为状态存不下就等于限流失效，宁可停手。被拒时返回 `{ ok:false, why:"限流状态写不进去" }`。自查：

```
node -e "const fs=require('fs'),p=require('path'),os=require('os');const d=p.join(process.env.BILI_ONE_HOME||p.join(os.homedir(),'.dsh','bili-one'),'state');fs.accessSync(d,fs.constants.W_OK);console.log('state 可写:',d)"
```

### 可选件

| 件 | 用在哪 | 缺了会怎样 |
|---|---|---|
| `ffmpeg` + `ffprobe` | 抽帧、看画面、ASR | 视频分析不可用，其余正常 |
| `yt-dlp` | 下载 | 下载不可用，其余正常 |
| Python + venv | **全部 B 站 API** | 什么都做不了，先跑 `setup` |

三个二进制在包里 `tools/` 下（不进 git，随 npm 包分发）。**从 git clone 的话没有**，跑一次：

```
node scripts/link-tools.mjs
node scripts/link-tools.mjs --ffmpeg-dir "D:/ffmpeg/bin" --ytdlp "D:/yt-dlp.exe"
```

脚本只认 `$DSH_HOME/tools/...` 或你显式给的路径，且**目标已存在就绝不覆盖**（要换加 `--force`）。

---

## 测试

```
node box/selftest.mjs    # 离线自检：op 数、参数表、各模块可否 require
node test/guard.mjs      # 写操作门禁 + 幂等键
node test/taint.mjs      # 外部内容注入剥离
node test/smoke.mjs      # 端到端冒烟（要联网）
node scripts/measure-face.mjs  # 门面成本：真实参数个数 / op 总数 / help 满量字符数
```

前三个不联网、不碰账号，可以在空数据目录里跑。

`test/` 下其余文件是按模块拆的单元测试，用到哪个跑哪个：

| 组 | 文件 |
|---|---|
| 写操作与配额 | `limits` `idempotency` `ratelimit` `origin-quota` `write-audit` `proof-delete` `channel-gate` |
| 内容与解析 | `bvid` `errcode` `errlog` `taint` `trim` `sprite` |
| 缓存与落盘 | `asr-cache` `frame-cache` `cache-migrate` `credibility-store` `emote-panel` `deadline` |
| 自检与诊断 | `verify` `diagnose` `history.live` |

`probe-*.mjs`（`probe-deep` / `probe-mcp` / `probe-search` / `probe-watch` / `probe-hostconfig`）是会真联网的探针，用来核对线上接口行为，不是回归测试。

---

## 目录

```
index.js              门面：一个工具、op 分发、参数拼装
client.js             设置页（客户端插件）
lib/
  mcp.mjs             Python MCP 客户端 + 工具白名单（29 个）
  paths.mjs           数据目录解析
  guard.mjs           写操作门禁
  taint.mjs           外部内容注入剥离
  write-guard.mjs     写工具清单与参数归一
  pool.mjs            候选池
  source.mjs          来源可信度
  credibility.mjs     账号可信度
  watch.mjs           ffmpeg/yt-dlp 调用与抽帧
  asr.mjs / ocr.mjs   语音识别 / 画面文字
vendor/
  bilibili-mcp/       Python 侧（mcp_server.py，29 工具）
  <其他>              只读参考，未接线
tools/                ffmpeg / ffprobe / yt-dlp（不进 git）
test/                 四个测试 + 探针
```

---

## 排错

**先打 `/health`。** 它不联网、不触发 MCP，进程活着没有、门面能路由几个 op，一次就看出来：

```
curl -s -H "Authorization: Bearer <宿主 token>" http://127.0.0.1:3081/api/bili-one/health
# {"ok":true,"status":"ok","plugin":"bili-one","uptimeSec":42,"ops":76,"tools":76,"tools_registered":1,"workspace":""}
```

> **裸 curl 会拿到 401，那不是插件坏了。** 插件路由挂在宿主下，DSH 把整条 `/api/*` 一起 gate 在宿主鉴权后面；
> 不带 token 的请求根本到不了这个 handler。想看数据最省事的办法是打开 DSH 设置页（走已登录会话）。
>
> 三个数字别混：`ops: 76` 是门面的 op 数（`tools` 是同值旧字段，留着兼容）；`tools_registered: 1` 才是注册到 DSH 的工具数 —— 模型侧只有 `bili` 一个。

（端口随你的 DSH 走，不一定是 3081；`tools` 是 0 或 `null` 说明工具箱没铺开，往下看。）

### 工具列表里没有 `bili`

- 插件装进的 profile 不是你正在跑的那个。用 `--profile` 起 DSH 时，插件要装到**同名** profile 里；装在默认 profile 里、却用别的 profile 启动，工具不会出现。
- 别按 `bili_one` 找。agent 侧工具名就是 `bili`；`bili_one` 只在 MCP 内部用，宿主工具列表里不存在这个名字。
- 只能走 HTTP 时，`POST <上面的前缀>/op`，body 是 `{"op":"...", ...参数}` —— 白名单只放只读 op 与安装/账号类，写 B 站的动作（点赞/投币/评论/动态/私信）不开放。

### DSH 起不来 / 参数不生效

- `--profile` 必须在子命令**前面**：`dsh --profile <名字> web --port 3100` 对，`dsh web --profile <名字>` 不生效。
- 不是每个 dsh 版本都有 `web` 子命令。没有就直接 `dsh`，端口用 `--port`。起服务时别把输出接进管道（`| tail` 之类）——带出的子进程会把父进程一起带走。

### 中文变乱码 / 搜索「答非所问」

Windows 上 Git Bash 调 `curl.exe` 会把中文参数转成 GBK 送出去，B 站按 GBK 解码，于是：

- 搜索**静默**退化成推荐流，返回码还是 `ok: true` —— 看着成功，内容跟关键词无关；
- 用 ASCII 关键词却正常。

判据：结果和关键词完全不搭，**先怀疑编码，不是搜索坏了**。两个解法：

```
curl --data-binary @payload.json ...          # 参数写进 UTF-8 文件走二进制提交
PYTHONIOENCODING=utf-8 python ...             # Python 侧要打中文 JSON 时
```

### 凭证与登录

- 凭证由 `login_start` / `login_poll` 扫码后自动写进 `<数据目录>/credentials.json`，**不要手改**。手改最常见的坏法是加了多余引号或换行，下次调用直接判定未登录。
- 二维码约 180 秒有效，回 `expired` 就重新 `login_start`；`login_poll` 要拿 `login_start` 返回的 `key` 反复调，直到 `ok`。
- 判当前身份：`bili({ op: "whoami" })`。

### 工具箱面板

设置页里 bili-one 的面板就是同一个工具箱：op 下拉（按能力分组）、参数表（只列当前 op 真正收的参数）、执行与返回。它和 agent 侧的 `bili({op})` 走同一张 op 表 —— 面板里点得动、模型那边就调得动，反过来也一样。面板只放只读 op 与安装/账号类，所以「点赞、发评论」这类动作要在对话里让模型做，面板里点不到。

---

## License

见 `LICENSE`。
