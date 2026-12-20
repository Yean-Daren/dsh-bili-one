/**
 * ops/discover.mjs · §4 榜单与发现五格（换血批次5 · 第一刀）
 * 底模：dsh-bili-watch 的「依赖注入」纪律——模块不知道宿主长什么样，闭包变量全部注入。
 * 搬运自 index.js §4 原文，语义零改动：hot/recommend/buzzwords/weekly/rank。
 * harvest 包裹照旧：收割失败不砸榜单返回，但失败要留一行日志可查（R23-3）。
 */
import { rankCandidates, applyDiversity, diversityToTau } from '../pool.mjs'
import { hardFilter } from '../pool.mjs'
import { enforceEchoCap, capCuratedEcho, markFromUps } from '../pool.mjs'
import { decideFreshness, freshCountOf, isFreshness, freshScoreWindow } from '../freshness.mjs'
import { decideRefresh, explainRefresh, applyRefresh, loadRefreshState, saveRefreshState, readFeedCache, writeFeedCache } from '../refresh.mjs'
import { engagementPct } from '../bili.mjs'
import { mergePool, pickMore, MORE_MAX, MORE_TAKE_DEFAULT } from '../more-pool.mjs'
import { applyOverlay } from '../probe-loop.mjs'
import { upsListFrom, upsMidsFrom } from '../ups-store.mjs'
import { loadShown, saveShown, addShown, suppressShown } from '../shown.mjs'

export function registerDiscover({ tool, mcpReady, call, harvest, cfgGet, trimArrays, getJson, readCred, annotate, seenOf, feed, hiddenOf, probeOverlay, axisNode, upsOf, shownFile }) { // getJson/readCred=施工单A 直连层注入；annotate=P0-c 分数落盘；seenOf=K2 判重查询；feed={stateFile,cacheFile} 三档刷新+片单缓存
  // ── 三档刷新 + 片单缓存（吸收自 dsh-bili-jar docs/ups-and-refresh.md §2/§5） ──
  // 0-3h 用缓存不重拉；打开面板且距上次探测≥3h → probe；≥6h 自动 probe；≥24h 全量。
  // 取流成功才推进 probedAt/fullAt（失败不推进，下次立刻重试）。
  async function recommendWithFeed(args, core) {
    if (!feed || !feed.stateFile || !feed.cacheFile) return core()
    const now = Date.now()
    const st = loadRefreshState(feed.stateFile)
    const opened = args.opened === true
    const ex = args.refresh === true ? { action: 'full', reason: 'forced' } : explainRefresh({ now, probedAt: st.probedAt, fullAt: st.fullAt, opened })
    const action = ex.action
    const cached = readFeedCache(feed.cacheFile)
    const useCache = args.refresh !== true && args.cache !== false
    if (useCache && action === 'none' && cached) {
      const { morePool: _mp, ...rest } = cached.result
      return { ...rest, cached: true, cacheAgeMs: now - cached.ts, refresh: { action, reason: ex.reason } }
    }
    let res
    let rawPool = null
    try { res = await core((raw) => { rawPool = Array.isArray(raw) ? raw : null }) } catch (e) { res = { ok: false, why: '推荐流异常：' + (e?.message ?? e) } }
    if (res && res.ok === true) {
      // 矩阵 :270：把这一批的**原始**候选（过滤前）留成余粮池，供「更多电子榨菜」按互动率再捞
      const pool = mergePool(rawPool || [], (res && res.morePool) || (Array.isArray(res.videos) ? res.videos : []))
      writeFeedCache(feed.cacheFile, { ts: now, result: { ...res, morePool: pool } })
      saveRefreshState(feed.stateFile, applyRefresh(st, action === 'none' ? 'probe' : action, now))
      return { ...res, refresh: { action, reason: ex.reason } }
    }
    if (cached && args.cache !== false) {
      const { morePool: _mp, ...rest } = cached.result
      return { ...rest, cached: true, stale: true, cacheAgeMs: now - cached.ts, refresh: { action, reason: ex.reason, failed: String((res && res.why) || 'unknown') } }
    }
    return res
  }
  // 矩阵 :330：探针画像 overlay 重排（confirm 话题加权 / reject 话题降权）。没有 overlay 权重时原样返回，不动顺序。
  function applyProbeOverlay(res) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.videos)) return res
    if (typeof probeOverlay !== 'function') return res
    let ov = null
    try { ov = probeOverlay() } catch { ov = null }
    const weights = ov && ov.weights ? ov.weights : {}
    if (!Object.keys(weights).length) return res
    const videos = applyOverlay(res.videos, { weights })
    const touched = videos.filter((v) => v && v._probe && v._probe.hits && v._probe.hits.length).length
    return { ...res, videos, probeOverlay: { topics: Object.keys(weights).length, touched } }
  }

  // ── 更多电子榨菜（矩阵 :270，吸收自 dsh-bili-jar index.js:1151-1216）──────
  // 不重新拉流：从上一批留下的余粮池（片单缓存 result.morePool）里按互动率捞 n 条接到片单后面。
  // 排除：已发过的 main + hidden（dismiss / 14 天无感）；剔空就诚实说池子干了。
  // 矩阵 :262：重复抑制 shown.json —— 最近 N 轮推荐给过的片，下一轮不再原样塞回来。
  // 只记「非缓存的成功推荐」；剔到低于保底 5 条整批保留（同 skipSeen 语义）。
  function applyShownDedup(out) {
    try {
      if (!shownFile || !out || typeof out !== 'object' || Array.isArray(out)) return out
      if (out.ok !== true || out.cached === true) return out
      const videos = Array.isArray(out.videos) ? out.videos : null
      if (!videos || !videos.length) return out
      const rounds = Math.max(0, Math.min(50, Number(cfgGet().shownRounds ?? 5) || 0))
      if (!rounds) return out
      const doc = loadShown(shownFile)
      const res = suppressShown(videos, doc, { rounds, floor: 5 })
      let next = out
      let info = null
      if (res.dropped > 0) {
        next = { ...out, videos: res.kept, count: res.keptCount }
        info = { dropped: res.dropped, kept: res.keptCount, rounds }
      } else if (res.note) {
        info = { dropped: 0, kept: res.keptCount, rounds, note: res.note, wouldDrop: res.wouldDrop }
      }
      const rec = addShown(doc, next.videos.map((it) => String((it && (it.bvid || it.b_id)) || '')))
      saveShown(shownFile, rec)
      return info ? { ...next, shown: info } : next
    } catch (e) {
      return out // shown 去重失败不砸榜单
    }
  }

  function moreFromPool(args = {}) {
    if (!feed || !feed.cacheFile) return { ok: false, why: '没接片单缓存，更多电子榨菜用不了' }
    const c = readFeedCache(feed.cacheFile)
    if (!c || !c.result) return { ok: false, why: '还没有片单，先刷一批（bili_recommend）' }
    const main = Array.isArray(c.result.videos) ? c.result.videos : []
    if (main.length >= MORE_MAX) return { ok: false, why: `已经 ${MORE_MAX} 条了，先看一阵子吧；想换就传 refresh:true 换一批` }
    const pool = Array.isArray(c.result.morePool) && c.result.morePool.length ? c.result.morePool : main
    let hidden = []
    if (typeof hiddenOf === 'function') {
      try { hidden = (hiddenOf(pool.map((v) => String((v && v.bvid) || ''))) || []).map(String) } catch { hidden = [] }
    }
    const exclude = new Set([...main.map((v) => String((v && v.bvid) || '')), ...hidden])
    const n = Math.min(MORE_MAX - main.length, Math.max(1, Number(args.n) || MORE_TAKE_DEFAULT))
    const r = pickMore({ pool, exclude, n })
    if (!r.picked.length) return { ok: false, why: '池子掏空了 —— 传 refresh:true 才会去拉新的' }
    const added = r.picked.map((v) => ({ ...v, more: true }))
    const newMain = [...main, ...added]
    const nextResult = { ...c.result, videos: newMain, count: newMain.length, moreCount: (Number(c.result.moreCount) || 0) + added.length }
    writeFeedCache(feed.cacheFile, { ts: c.ts || Date.now(), result: nextResult })
    const { morePool: _mp, ...rest } = nextResult
    return { ...rest, ok: true, more: true, added, left: r.left }
  }

  // ── 榜：站级答案，不用给 BV 号 ────────────────────────────────────────
  tool({
    name: 'bili_hot',
    description: '热门视频榜。想知道「现在整个站在看什么」时用，比自己搜更接近真实风向。',
    parameters: {
      page: { type: 'number', description: '第几页（默认 1）' },
      size: { type: 'number', description: '每页几条（默认 20）' },
    },
    async execute(args) {
      const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      const r = await call('bili_hot_videos', { pn: Math.max(1, Number(args.page) || 1), ps: Math.min(50, Number(args.size) || 20) })
      try { harvest(r, { sourceOp: 'hot', minViews: cfgGet().candMinViews }) } catch (e) { console.warn('[bili-one] harvest 失败（R23-3）：', e?.message ?? e) }
      return r
    },
  })

  tool({
    name: 'bili_recommend',
    description: '首页推荐流 —— 按**你自己的账号画像**推的，不是全站榜。想「随便刷点什么」或看自己最近的口味就走这里。',
    parameters: {
      size: { type: 'number', description: '几条（默认 20，最多 40）' },
      ranked: { type: 'boolean', description: '按本地池规则重排（吸收自 dsh-bili-jar 的 pool）：质量/新鲜度/兴趣匹配/小众度/亲和度/反标题党六项加权。返回里每条带 _score 与 _why 解释。默认关闭，保持 B 站原序。' },
      skipSeen: { type: 'boolean', description: '剔掉候选池里已存在的（给过的/收过的），避免同一批片子反复出现在推荐里。默认开启；剔到不足 5 条时整批保留不剔（返回 skipSeen.note 说明）。传 false 关掉，看 B 站原样。' },
      diversity: { type: 'number', description: '多样性 0–1（默认 0）：>0 时前 3 名固定，其余按分数加 Gumbel 噪声重排，避免每次都推同一批；0 保持确定排序' },
      seed: { type: 'number', description: '多样性重排随机种子（默认 1）：同种子同结果，可复现' },
      freshness: { type: 'string', description: "时效模式：news（14 天衰减，默认）/ evergreen（365 天软衰减）/ auto（按候选年龄中位数自动判定，>90 天且近两周<2 条新内容才判常青）" },
      minMinutes: { type: 'number', description: '硬过滤：最短时长（分钟），短于它的剔除' },
      maxMinutes: { type: 'number', description: '硬过滤：最长时长（分钟），长于它的剔除' },
      minPlay: { type: 'number', description: '硬过滤：最低播放量' },
      allowCharging: { type: 'boolean', description: '硬过滤：是否保留充电专属（isCharge）；默认剔除' },
      allowReplay: { type: 'boolean', description: '硬过滤：是否保留直播回放/录播（标题或作者含回放等词）；默认剔除' },
      echoCap: { type: 'number', description: '防回音室：熟人来源（关注 UP，fromUpList）最多几条；默认 1（需配合 upMids 使用）' },
      upMids: { type: 'array', items: { type: 'number' }, description: '关注 UP 的 mid 列表：命中者标 fromUpList（配合 bili_followings）' },
      opened: { type: 'boolean', description: '像用户刚打开面板那样检查：距上次探测≥3h 才重探（默认 false，走 6h 自动档）' },
      refresh: { type: 'boolean', description: '强制全量刷新（跳过缓存与档位）' },
      cache: { type: 'boolean', description: 'false=不读缓存强制取流（仍写缓存）' },
      more: { type: 'boolean', description: '「更多电子榨菜」：不重新拉流，从上一批留下的余粮池里按互动率（赞+币×2+藏×2）捞 n 条接到片单后面。默认 false' },
      n: { type: 'number', description: 'more 时捞几条（默认 3，最多 10；片单到 30 条就停）' },
    },
    async execute(args) {
      if (args.more === true) return applyProbeOverlay(moreFromPool(args))
      const out = await recommendWithFeed(args, async (onRaw) => {
      // 直连优先（分层设计兑现）：rcmd 接口只要 cookie（buvid3+SESSDATA 可选），无 wbi 签名；
      // 失败再回退 MCP 桥 —— 没装 venv 也有首页推荐流（施工单 A）
      const ps = Math.min(40, Math.max(1, Number(args.size) || 20))
      let r = null
      let d = null // 提出 try 外：R-14 第6条回退报错要引用 d.why，防 catch 后未定义
      try {
        d = await getJson('https://api.bilibili.com/x/web-interface/index/top/feed/rcmd?ps=' + ps + '&fresh_type=4&feed_version=V8', readCred ? readCred() : undefined)
        if (d && d.ok && Array.isArray(d.data && d.data.item)) {
          r = {
            ok: true,
            via: 'direct',
            videos: d.data.item.filter((it) => it && it.bvid).map((it) => ({ // 2026-12-10 广告位/占位空项过滤（大肥鱼观察项①）
              bvid: it.bvid || '', // rcmd 新版带 bvid；缺失不假造（aid→bvid 需编码算法，乱编=造假）
              title: String(it.title || '').replace(/<[^>]+>/g, ''),
              author: it.owner && it.owner.name,
              mid: (it.owner && it.owner.mid != null) ? String(it.owner.mid) : '', // 矩阵 :265：熟人名单/fromUpList 需要 UP mid
              play: it.stat && it.stat.view,
              duration: it.duration,
              pubdate: it.pubdate,
              tag: String(it.tag || '').split(',').filter(Boolean)[0],
              // 2026-12-10 大肥鱼：rcmd item 本带 pic 封面直链，之前漏映射导致前端永远没图（封面全灰根因①）
              pic: (() => { const p = String(it.pic || ''); return p.startsWith('//') ? 'https:' + p : p })(),
              pct: engagementPct(it.stat), // 矩阵 :270：赞/币/藏占比，更多电子榨菜按它排先后
            })),
          }
        }
      } catch (e) { console.warn('[bili-one] harvest 失败（R23-3）：', e?.message ?? e) }
      if (!r) {
        // R-14 第6条：回退报错带直连原始原因（getJson 失败形状={ok:false,why}）
        const directWhy = d && d.why ? ('直连失败(' + d.why + ')') : '直连无结果'
        const ready = await mcpReady()
        if (!ready.ok) return { ok: false, why: directWhy + '，MCP 也不可用(' + ready.why + ')' }
        r = await call('bili_recommend', { ps })
      }
      // K2（12-11）：判重历史必须在 harvest 之前查清 —— 顺序反了，本批会被 harvest 写进池、
      // 随后被当成「给过」整批剔掉，推荐流会凭空消失。
      const rawVideos = Array.isArray(r?.videos) ? r.videos : (Array.isArray(r) ? r : null)
      try { if (rawVideos && rawVideos.length && typeof onRaw === 'function') onRaw(rawVideos) } catch { /* 余粮记账失败不砸推荐流 */ }
      let seenInfo = null
      if (args.skipSeen !== false && rawVideos && rawVideos.length && typeof seenOf === 'function') {
        try {
          seenInfo = seenOf(rawVideos.map((it) => String((it && (it.bvid || it.b_id)) || '')))
        } catch { seenInfo = null }
      }
      try { harvest(r, { sourceOp: 'recommend', minViews: cfgGet().candMinViews }) } catch (e) { console.warn('[bili-one] harvest 失败（R23-3）：', e?.message ?? e) }

      // K2：剔掉池里已存在的，但留保底 —— 剔到不足 5 条就整批不动。
      // 宁可重复几条，也别交一个空列表：空列表分不清「真没新片」还是「过滤过头了」。
      let skipNote = null
      if (seenInfo && Array.isArray(seenInfo.known) && seenInfo.known.length) {
        const drop = new Set(seenInfo.known)
        const kept = rawVideos.filter((it) => !drop.has(String((it && (it.bvid || it.b_id)) || '')))
        const floor = Math.min(5, rawVideos.length)
        if (kept.length >= floor) {
          skipNote = { skipped: rawVideos.length - kept.length, kept: kept.length, floor }
          r = Array.isArray(r) ? kept : { ...r, videos: kept }
        } else {
          skipNote = { skipped: 0, kept: rawVideos.length, floor, note: `可剔 ${rawVideos.length - kept.length} 条，但会低于保底 ${floor} 条，整批保留` }
        }
      }

      // 矩阵 :331：dismiss 永久负反馈 + skip 窗口内无感（经 hiddenOf 注入）→ 从普通推荐流剔掉
      let hiddenNote = null
      if (typeof hiddenOf === 'function') {
        const curH = Array.isArray(r?.videos) ? r.videos : (Array.isArray(r) ? r : null)
        if (curH && curH.length) {
          try {
            const hidden = hiddenOf(curH.map((it) => String((it && (it.bvid || it.b_id)) || '')))
            const drop = new Set((hidden || []).map(String))
            if (drop.size) {
              const kept = curH.filter((it) => !drop.has(String((it && (it.bvid || it.b_id)) || '')))
              hiddenNote = { dropped: curH.length - kept.length, kept: kept.length }
              r = Array.isArray(r) ? kept : { ...r, videos: kept }
            }
          } catch (e) { console.warn('[bili-one] 负反馈过滤失败（矩阵 :331）：', e?.message ?? e) }
        }
      }

      // 熟人名单（矩阵 :265）：ups.json 的 regular+observing 自动并入 upMids；显式 upMids 取并集
      let upsDoc = null
      try { if (typeof upsOf === 'function') upsDoc = upsOf() } catch (e) { console.warn('[bili-one] ups 读失败（矩阵 :265）：', e?.message ?? e) }
      const mergedUpMids = [...new Set([...(Array.isArray(args.upMids) ? args.upMids : []).map(String), ...upsMidsFrom(upsDoc)])]
      // 防回音室标记：upMids → fromUpList（在硬过滤前打标，拦截不掉原顺序）
      if (mergedUpMids.length) {
        const curU = Array.isArray(r?.videos) ? r.videos : (Array.isArray(r) ? r : null)
        if (curU) {
          const marked = markFromUps(curU, mergedUpMids)
          r = Array.isArray(r) ? marked : { ...r, videos: marked }
        }
      }
      // 硬过滤（吸收自 dsh-bili-jar pool.mjs 的 passesHard）：时长/播放/充电/直播回放
      let filteredInfo = null
      if (args.minMinutes != null || args.maxMinutes != null || args.minPlay != null || args.allowCharging === true || args.allowReplay === true) {
        const curF = Array.isArray(r?.videos) ? r.videos : (Array.isArray(r) ? r : null)
        if (curF) {
          const hf = hardFilter(curF, { minMinutes: args.minMinutes, maxMinutes: args.maxMinutes, minPlay: args.minPlay, allowCharging: args.allowCharging === true, allowReplay: args.allowReplay === true })
          filteredInfo = { before: curF.length, kept: hf.keptCount, dropped: hf.dropped, droppedTotal: hf.droppedTotal }
          r = Array.isArray(r) ? hf.kept : { ...r, videos: hf.kept }
        }
      }

      // 重排（吸收自 dsh-bili-jar/lib/pool.mjs 的打分规则）。
      // 默认不动顺序：B 站的推荐流本身已经过一轮排序，本地规则只在
      // 「想按自己口味挑」或「有配置兴趣」时才介入。
      const wantRanked = args.ranked === true
      const interestWords = (cfgGet().interests || []).slice()
      const interests = interestWords.map((w) => (typeof axisNode === 'function' ? axisNode(w) : w)) // 矩阵 :249：词 → 轴树节点（groups/subs/none）
      if (wantRanked || interests.length) {
        const list = Array.isArray(r?.videos) ? r.videos : (Array.isArray(r) ? r : null)
        if (list && list.length) {
          // 池内 tag 文档频率现算：nicheScore 要知道「这个标签在这批候选里多罕见」
          const tagDf = new Map()
          for (const it of list) for (const t of (it.tags || [])) tagDf.set(String(t).toLowerCase(), (tagDf.get(String(t).toLowerCase()) || 0) + 1)
          // 时效模式：news / evergreen 明确指定；auto 按合格条目年龄中位数判（>90 天且近两周新内容 <2 条才判常青）
          const freshArg = String(args.freshness || 'news').toLowerCase()
          const ages = list.map((it) => { const ts = Number(it?.pubdate); return Number.isFinite(ts) && ts > 0 ? (Date.now() / 1000 - ts) / 86400 : null }).filter((n) => n !== null)
          const freshDecided = freshArg === 'auto' ? decideFreshness(ages, { freshCount: freshCountOf(list, 14) }) : { freshness: isFreshness(freshArg) ? freshArg : 'news', medianAge: 0, reason: freshArg === 'evergreen' ? '指定 evergreen' : '指定 news' }
          const freshMode = freshDecided.freshness
          const upsList = upsListFrom(upsDoc)
          const ranked = rankCandidates(list, { interests, tagDf, total: list.length, freshness: freshMode, freshWindow: freshScoreWindow(freshMode, 14), upsList })
          const divN = Math.max(0, Math.min(1, Number(args.diversity) || 0))
          let rankedFinal = divN > 0 ? applyDiversity(ranked, { tau: diversityToTau(divN), keepTop: 3, seed: args.seed ?? 1 }) : ranked
          const echoCapN = args.echoCap === undefined ? 1 : Math.max(0, Number(args.echoCap) || 0)
          let echoInfo = null
          if (rankedFinal.some((x) => x && x.fromUpList)) {
            const ec = capCuratedEcho(rankedFinal, ranked, echoCapN)
            rankedFinal = ec.main
            echoInfo = { cap: echoCapN, trimmed: ec.trimmed, echo: ec.echo }
          }
          // P0-c：把 _score/_why 回填进候选池 why 列 —— 重排结果不落盘，下次会话就只剩「推了什么」没有「为什么」
          try { if (typeof annotate === 'function') annotate(rankedFinal, { sourceOp: 'recommend' }) } catch (e) { console.warn('[bili-one] 打分落盘失败（P0-c）：', e?.message ?? e) }
          const tail = { ...(skipNote ? { skipSeen: skipNote } : {}), ...(hiddenNote ? { hidden: hiddenNote } : {}), ...(filteredInfo ? { filtered: filteredInfo } : {}), ...(echoInfo ? { echo: echoInfo } : {}) }
          if (Array.isArray(r?.videos)) return { ...r, videos: rankedFinal, ranked: true, rankedBy: { interests: interestWords, freshness: { mode: freshMode, medianAge: Number((freshDecided.medianAge || 0).toFixed(1)), reason: freshDecided.reason }, ...(divN > 0 ? { diversity: divN, seed: args.seed ?? 1 } : {}) }, ...tail }
          return { ok: true, count: rankedFinal.length, videos: rankedFinal, ranked: true, rankedBy: { interests: interestWords, freshness: { mode: freshMode, medianAge: Number((freshDecided.medianAge || 0).toFixed(1)), reason: freshDecided.reason }, ...(divN > 0 ? { diversity: divN, seed: args.seed ?? 1 } : {}) }, ...tail }
        }
      }
      if (filteredInfo && Array.isArray(r)) return { ok: true, videos: r, ...(hiddenNote ? { hidden: hiddenNote } : {}), filtered: filteredInfo }
      return { ...(r && typeof r === 'object' && !Array.isArray(r) ? r : {}), ...(skipNote ? { skipSeen: skipNote } : {}), ...(hiddenNote ? { hidden: hiddenNote } : {}), ...(filteredInfo && !Array.isArray(r) ? { filtered: filteredInfo } : {}) }
      })
      return applyShownDedup(applyProbeOverlay(out))
    },
  })

  tool({
    name: 'bili_buzzwords',
    description: '热门搜索词。看大家在搜什么 —— 比热榜更早，也更碎。',
    parameters: {
      page: { type: 'number', description: '第几页（默认 1）' },
      size: { type: 'number', description: '每页几条（默认 20）' },
    },
    async execute(args) {
      const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      return call('bili_hot_buzzwords', { page_num: Math.max(1, Number(args.page) || 1), page_size: Math.min(50, Number(args.size) || 20) })
    },
  })

  tool({
    name: 'bili_weekly',
    description: '每周必看。一周一批，比日榜耐看。',
    parameters: {
      week: { type: 'number', description: '第几周；0 或不填 = 最新一期' },
      limit: { type: 'number', description: '最多几条（默认 20，最多 50）' },
    },
    async execute(args) {
      const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      const r = await call('bili_weekly_hot', { week: Math.max(0, Number(args.week) || 0) })
      try { harvest(r, { sourceOp: 'weekly', minViews: cfgGet().candMinViews }) } catch (e) { console.warn('[bili-one] harvest 失败（R23-3）：', e?.message ?? e) }
      return trimArrays(r, { max: Math.min(50, Number(args.limit) || 20) })
    },
  })

  tool({
    name: 'bili_rank',
    description: '分区排行榜。比全站热榜更细，能看某个区里谁在涨。',
    parameters: {
      category: { type: 'string', description: '分区 tid 或英文名；不填 = all（全站）' },
      day: { type: 'number', description: '3=三日榜 / 7=周榜；默认 3' },
      limit: { type: 'number', description: '最多几条（默认 20，最多 50）' },
    },
    async execute(args) {
      const ready = await mcpReady()
      if (!ready.ok) return { ok: false, why: ready.why }
      const r = await call('bili_rank', { category: String(args.category || 'all'), day: Number(args.day) === 7 ? 7 : 3 })
      try { harvest(r, { sourceOp: 'rank', minViews: cfgGet().candMinViews }) } catch (e) { console.warn('[bili-one] harvest 失败（R23-3）：', e?.message ?? e) }
      return trimArrays(r, { max: Math.min(50, Number(args.limit) || 20) })
    },
  })
}
