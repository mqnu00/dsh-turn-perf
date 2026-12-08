# dsh-turn-perf

[English](README.md) | 简体中文

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI 增加「逐轮性能」小标签。

DSH 内置统计条显示的是**整个会话**的平均 TTFT 与生成速度。本插件把同样的数字按**每一轮对话**显示在消息操作栏里，也就是内置「用量」和时钟所在的那一行：

- 折叠态是紧凑按钮，显示该轮 tok/s（没有 token 上报时显示首字延时）
- 点击后按内置统计详情弹窗同款样式与定位展开：首字时间、token 输出速度、输出 token、步数/样本数、模型时间与工具时间
- 详情弹窗里还会给出该轮**最快与最慢的首字时间**（标步号），以及**最快与最慢的单步输出速度**（标步号与对应 token 数）

这是一个零依赖、双端（Host + Client）的 Cordis bundle：无需构建，运行时不引入任何包。

## 效果预览

速度小标签位于「用量」和时钟之间，点击即可展开该轮的详细数据：

<img width="835" height="535" alt="image" src="https://github.com/user-attachments/assets/adbd238f-e779-47aa-9b66-a83d9326416a" />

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

速度为 `decodeTokens / (decodeMs / 1000)`，与内置统计条定义一致。数值来自全日志投影，分页与压缩不会改变它，并通过投影 checkpoint 在重启后保持。

首字时间的最快/最慢按步比较，跳过首字之前发生过重试的步骤（那种 TTFT 会把失败尝试与退避算进去）；两项区间都需要一轮里至少两个有效样本才显示。

输出速度的最快/最慢也按步比较。有效样本要求该步上报了输出 token、解码窗口（首字 → 消息组装）不短于 500ms，且首字之后没有发生重试：窗口太短只是分块到达的突发（79 个 token 在首字后 178ms 内提交会读成 444 tok/s），重试则会把退避时间算进解码时间。平均速度一行仍沿用内置定义（包含重试），所以遇到长时间重试的轮次，速度区间可能整体高于平均速度。

checkpoint 最多保留 200 轮（新的优先）。没有首字记录或没有提供方输出 token 上报的轮次不显示标签。checkpoint 格式带版本号；版本升级后投影会在下次读取时从会话日志重新计算，而不信任旧格式的行。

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
