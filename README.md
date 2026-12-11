# dsh-bili-one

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

把本包当作 DSH 插件安装（`@yean/dsh-bili-one`），DSH 的 `engines` 要求：

```
dsh  >= 0.2.1-rc.2
node >= 22
```

装完重启 DSH，工具列表里会出现 `bili`。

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

返回全量说明书（当前约 3.1K 字符，随 op 增多而变长）。抽屉共八栏：看 / 榜 / 信 / 播 / 发 / 记 / 跑 / 账号（榜、信 两栏目前是预留位，还没有 op）。只看一类：

```
bili({ op: "help", drawer: "看" })
```

**打错 op 也会救你**：任何未知 op 会返回 `search` —— 按关键词在 op 表里模糊匹配，把你需要的那个名字找出来。

> 给「没有任何上下文」的模型：不要凭想象猜 op 名。先 `op:"help"` 看目录，或者随便写一个词让它回 `search`。

### 结果长什么样

一律：

```json
{ "ok": true,  "data": { ... } }
{ "ok": false, "why": "人话原因", "hint": "下一步怎么办" }
```

失败不抛异常，靠 `ok` 判断。

写操作（评论、三连、关注、动态等 6 个 op）支持幂等：传 `"requestId": "任意稳定字符串"`，同一个键 24 小时内重复调用直接返回首次结果、不会重复发。不传也会自动用「op + 参数哈希」兜底，所以重试是安全的。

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
- 其他常用：`comments` 读评论区、`video` 看视频信息、`search` 搜东西、`user` 看用户、`dynamics` 看动态。
- 查状态：`whoami` 看登录身份；`config` 读设置（含 `autoComment` 开关，决定要不要带 `force`）。
- 手动 op 全部同步：`reply` 返回 `ok:true` 就是已经发出去了。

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
node test/guard.mjs      # 写操作门禁 + 幂等键        76 项
node test/taint.mjs      # 外部内容注入剥离            32 项
node test/smoke.mjs      # 端到端冒烟（要联网）
node test/measure.mjs    # 模型看见的工具描述占多少 token
```

前两个不联网、不碰账号，可以在空数据目录里跑。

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

## License

见 `LICENSE`。
