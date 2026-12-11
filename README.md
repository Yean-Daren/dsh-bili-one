# dsh-bili-one

一个 DSH 插件：把 B 站这件事收成**一个工具面**。扫码登录、刷首页、看视频、搜东西、发评论、看画面、做画像，全走同一个门面 `bili`。

它合并了 `dsh-bili-subagent` / `dsh-bili-whale` / `dsh-bili-humanism` / `surfcore` 的 B 站能力，只留一份凭证、一个调度器、一个页面。

---

## 它解决什么

原来四个包各自登录、各自持凭证、各自排任务，副作用是同一个账号被四个调度器抢。现在：

- **一份凭证**：`<数据目录>/credentials.json`，四个包共用
- **一个调度器**：谷时执行，带限流表，写操作可幂等重放
- **一个页面**：设置页只有一处
- **一个门面**：模型只看见 `bili` 一个工具，op 分九类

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
bili({ op: "setup", check: true })     // 体检：看缺什么
bili({ op: "setup" })                  // 铺 Python 侧（拷 mcp_server.py + 建 venv + pip install）
bili({ op: "login" })                  // 扫码登录，给一张二维码
```

扫码后凭证落在数据目录，之后不用再登。

**Python 侧是必须的**。B 站 API 由 `vendor/bilibili-mcp/mcp_server.py` 提供（29 个 MCP 工具），Node 侧只是门面。`setup` 会：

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

返回全量说明书（约 6.6K 字符，九类抽屉）。只看一类：

```
bili({ op: "help", drawer: "视频" })
```

**打错 op 也会救你**：任何未知 op 会返回 `search` —— 按关键词在 op 表里模糊匹配，把你需要的那个名字找出来。

> 给「没有任何上下文」的模型：不要凭想象猜 op 名。先 `op:"help"` 看目录，或者随便写一个词让它回 `search`。

### 结果长什么样

一律：

```json
{ "ok": true,  "data": { ... } }
{ "ok": false, "why": "人话原因", "hint": "下一步怎么办" }
```

失败不抛异常，靠 `ok` 判断。写操作带 `requestId` 时可按幂等键重放。

---

## 数据目录与配置

默认 `~/.dsh/bili-one`，可用环境变量覆盖：

```
BILI_ONE_HOME=D:\somewhere\bili-one
```

里面放：`credentials.json`（凭证）、`.venv`（Python 环境）、`mcp_server.py`、`state/`（调度与限流状态）、`install.log`。

**限流状态目录不可写时，写操作会直接拒绝执行** —— 因为状态存不下就等于限流失效，宁可停手。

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
