# dsh-turn-perf

[English](README.md) | 简体中文

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI 增加「逐轮性能」小标签。

DSH 内置统计条显示的是**整个会话**的平均 TTFT 与生成速度。本插件把同样的数字按**每一轮对话**显示在消息操作栏里，也就是内置「用量」和时钟所在的那一行：

- 折叠态是紧凑按钮，显示该轮 tok/s（没有 token 上报时显示首字延时）
- 点击后按内置统计详情弹窗同款样式与定位展开：首字时间、token 输出速度、输出 token、步数/样本数、模型时间与工具时间
- 详情弹窗里还会给出该轮**最快与最慢的首字时间**（标步号），以及**最快与最慢的单步输出速度**（标步号与对应 token 数）

运行中还会在「深度求索中，用时 4分16秒 ···」的右侧追加一小段实时数据（本文档下称「运行条」）：

- **上一步**的精确首字与输出速度：`上一步 首字 1.62s · 83.5 tok/s`（鼠标悬停显示步号、输出 token 与解码时长）
- 万一拿不到那一步的精确读数，左半段就退回 Host 投影里的**本轮平均**：`本轮 首字 3.7s · 144 tok/s`（悬停显示样本数与原因）。左半段因此永远不会是空的——这一点很重要，因为浏览器里的「每步首字时间」是 `finalNode.timing` 这种**客户端观测值**：只有亲眼看那一步流过才存在，页面重连或历史重载后所有已结束步骤都读作「无时间戳」，精确读数会整段消失
- 当前步一开始输出，就换成**本步**的实时速度：`本步 ~98 tok/s`。提供方用量要等该步组装完成才到，所以这一步的速度只能用流式字符数折算，前面带 `~` 表示估算；悬停提示会写明折算比例（字符/token，按该轮已结束的步骤自动校准）
- 流停住时实时速度会自然衰减到 0，此时 `本步` 半段直接隐藏，避免出现 `~0.0 tok/s` 这种「像坏了」的读数
- **用量**：本轮**计费总量**（未缓存输入 + 缓存读 + 缓存写 + 输出），实时跳动，单位自动在 k/m 之间切换；悬停给出四段明细（输出里含当前步的实时估算）以及**会话累计**（和内置底栏「25.4M tok」同一个量）
  - 口径说明：`turnPerf` 投影只有输出 token，所以输入/缓存改用**基线差值**算——本轮第一次被看到时记下 `tokenUsage` 的会话总量，之后每次取差值；这样连「没有可见内容、不产生消息行」的工具步也能算进去
  - 基线按会话记在 `sessionStorage` 里，刷新页面不会丢；但**本回合开始之后才打开页面**时拿不到更早的基线，此时只统计打开之后的量，悬停里会写明这一点

这是一个零依赖、双端（Host + Client）的 Cordis bundle：无需构建，运行时不引入任何包。版本历史见 [CHANGELOG.md](CHANGELOG.md)。

## 效果预览

速度小标签位于「用量」和时钟之间，点击即可展开该轮的详细数据：

<img width="835" height="535" alt="image" src="https://github.com/user-attachments/assets/adbd238f-e779-47aa-9b66-a83d9326416a" />

运行条在真实会话里的样子（英文界面，直接截的「深度求索中」那一行）：

![真实会话中的运行条](docs/running-strip-live.png)

同一个运行条的离线渲染（中文界面，用本仓库的 `scripts/strip-harness.html`，无真实会话即可复现）：

![运行条离线渲染](docs/running-strip.png)

真实会话里退回「本轮平均」时的样子（历史还在加载，精确读数不可用）：

![运行条退回本轮平均](docs/running-strip-turn-average.png)

## 安装

从 GitHub 安装：

```bash
dsh plugin --profile web add git+https://github.com/mqnu00/dsh-turn-perf.git
```

开发时从本地目录安装：

```bash
dsh plugin --profile web add /dsh-turn-perf 的绝对路径
```

安装后刷新 Web 页面一次。只有在 DSH 源码目录运行了 `pnpm run dev:web` 监听时，浏览器端改动才能免刷新生效；Host 端 bundle 变更通常需要重启 Harness。

## 原理

- **Host**（`index.js`）在 `ctx.sessionProjections` 上注册 `turnPerf` 投影单元（注册表不存在时插件仍能启动）。`lib/fold.js` 是纯 fold，沿用内置 `sessionStats` 的边界定义，只是把统计按轮号分组：
  - `step/start` → `assistant/message` 算模型时间
  - 首个非空流式 delta（步内重试不重置）算 TTFT，同时更新该轮最快/最慢首字时间
  - 首字 → 消息组装（且该步有提供方用量）算解码时间与输出 token，同时更新该轮最快/最慢单步速度
  - `tool/call` → `tool/result` 算工具时间
- **Client**（`client.js`）向 `conversation.chat.assistant-actions` 消息操作栏（内置「用量」与时钟所在那一行）注册一项，读取 `useProjection('turnPerf')`；不导入任何 Harness Client 包，颜色字体全部走主题变量。
- **运行条**（同样在 `client.js` 里，纯 Client 侧，Host 不需要重启）：
  - `conversation.composer.dock` 里挂一个**不渲染任何 DOM** 的发布者，从 Chat 快照（`legacy.nodes` 的已结束消息 + `legacy.partial` 的流式块）算出「上一步读数 + 本步已输出字符数」，用一个 `useChat` 选择器返回稳定 JSON，只在真正变化时才重渲染
  - 内置的「深度求索中」一行**没有声明插槽**，所以由一段模块级的 DOM 呈现器负责：取 `[data-chat-running]` 的最后一个子元素（即标签容器），把一条 `.dtp_live` 追加到它的最后一个子节点位置上——也就是「用时 XX」的右侧
  - 呈现器跑一条 200ms 节流的 `requestAnimationFrame` 循环，用最近 1.6s 的字符增量算出速度，并用 8 个已结束步骤的字数/token 比例把字符折算成 token；该步结束后，精确读数会立刻替换掉估算值
  - 左半段的取值顺序：先要 Chat 快照里那一步的精确读数；拿不到就退回 `useProjection('turnPerf')` 里最近一轮的平均（`ttftSampleMs/ttftSamples`、`speedSampleTokens/speedSampleMs`，都是 Host 持久化的干净样本），所以重连之后左半段也不会空
  - 用量段：`turnPerf` 的 `decodeTokens`（本轮已结算输出）+ 当前步的字符估算；会话累计读 `useProjection('tokenUsage')`（`uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`），只放在 tooltip 里，不占条面
  - 上一步读数要求该步有 durability 时间戳（`timing.stepStartTime/firstTokenTime/completedTime`）且解码窗口不短于 250ms；被中断的步骤、以及只跑了 178ms 的分块突发不会伪造出一个速度
  - 发布者挂上座位后会在 `<html>` 上盖一个 `data-turn-perf-ready="1"`：排查「为什么没显示」时先看这个属性——没有它就说明插槽没挂载，有它就说明当时没有可显示的数据（运行行或快照是空的）

投影同时保留内置边界与整轮原始合计（步数、模型/工具时间、TTFT、解码时间与 token）。弹窗里的平均行与最快/最慢行使用同一组样本，因此平均值一定落在区间内：TTFT 样本要求该步产生了首字且首字之前没有重试；速度样本要求该步上报了输出 token、解码窗口不短于 500ms、且首字之后没有重试。token 总数与步数仍是整轮数字，首字样本数一行会标明因重试被排除的步数。

速度窗口有意排除两类数据：短于 500ms 的分块突发（79 个 token 在首字后 178ms 内提交会读成 444 tok/s），以及被重试污染的解码窗口（重试退避会计入时间）。原始合计仍保留在投影里并与 `sessionStats` 一致；弹窗显示的平均值使用过滤后的样本，这样有重试的轮次也能解释得通。

checkpoint 最多保留 200 轮（新的优先）。没有首字记录或没有提供方输出 token 上报的轮次不显示标签。checkpoint 格式带版本号；版本升级后投影会在下次读取时从会话日志重新计算，而不信任旧格式的行。

运行条只用 Client 已有的数据：精确值来自 Chat 快照里已结束消息的时间戳与用量，实时值来自流式块的字数。窗口宽度小于 520px 时运行条自动隐藏，避免把「用时」挤成两行。

## 验证

```bash
npm run verify
```

检查 JS 语法、bundle manifest、fold（含 checkpoint 校验），并用假模块加载器验证 Client 插槽注册。

不用 GUI 也能查看真实会话的逐轮数字：

```bash
zstd -dc session.v4.jsonl.zstd > /tmp/session.jsonl
npm run replay -- /tmp/session.jsonl
```

该 fold 已用一份 607 个事件的真实会话与内置 `sessionStats` 交叉核对：步数、模型/工具时间、TTFT、解码时间与输出 token 完全一致。

## 许可

MIT
