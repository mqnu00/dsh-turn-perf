# dsh-turn-perf

[简体中文](README.zh.md) | English

Per-turn performance pill for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI.

DSH's built-in stats bar reports **whole-session** TTFT and decode speed. This plugin adds the same numbers **per conversation turn**, in the message action row beside the built-in token-usage pill and the clock:

- a compact trigger button showing that turn's tok/s (or TTFT when no tokens were reported)
- click it to open the same styled, trigger-anchored detail dialog used by the built-in stats UI, with TTFT, token output speed, output tokens, step/sample counts, model time and tool time
- the dialog also shows that turn's **fastest and slowest TTFTs** (with the step number) and **fastest and slowest step speeds** (with the step number and the token count behind them)

While a turn runs, the plugin also appends a compact strip to the right of the built-in "深度求索中，用时 4分16秒 ···" label:

- the **previous step**'s exact TTFT and decode speed — `上一步 首字 1.62s · 83.5 tok/s` (hover for the step number, output tokens, and decode window)
- when that reading is unavailable, the left half falls back to the Host projection's **turn average** — `本轮 首字 3.7s · 144 tok/s` (hover shows the sample count and why): a step's first-token time lives in `finalNode.timing`, a *client-observed* value that only exists in the browser that watched the step stream, so a reconnect makes every settled step look untimed
- as soon as the open step streams, the **current step**'s live speed — `本步 ~98 tok/s`. Provider usage only lands when the step assembles, so this half is estimated from streamed characters and marked with `~`; the tooltip names the characters-per-token ratio, calibrated on that turn's settled steps
- a stalled stream decays to zero, and the live half then leaves the row instead of showing `~0.0 tok/s`
- **usage**: this turn's **billed tokens** (uncached input + cache read + cache write + output), ticking live, with the unit switching between k and m; hover for the four-part breakdown (the output part includes the open step's estimate) and the **session total** (the same quantity the built-in footer shows as `25.4M tok`)
  - `turnPerf` keeps output tokens only, so input and cache traffic come from a **baseline delta**: the presenter records the session totals the first time it sees the turn and subtracts them from every later reading, which also covers steps that never surface a message row (tool-only steps)
  - the baseline is kept per Session in `sessionStorage`, so a page reload does not reset it; a page opened *after* the turn started has no earlier baseline, and the tooltip says so

It is a dependency-free, dual-face Cordis bundle: no build step, no runtime package imports.
Version history: [CHANGELOG.md](CHANGELOG.md).

## Preview

The speed pill sits between "usage" and the clock; clicking it opens the per-turn detail panel:

<img width="835" height="535" alt="image" src="https://github.com/user-attachments/assets/adbd238f-e779-47aa-9b66-a83d9326416a" />


The strip in a live session (English UI), captured from the running row itself:

![running strip in a live session](docs/running-strip-live.png)

And the same strip rendered offline, without a live Session (Chinese UI), from `scripts/strip-harness.html`:

![running strip harness](docs/running-strip.png)

The turn-average fallback in a live session (history still loading, so no exact reading yet):

![running strip turn average](docs/running-strip-turn-average.png)

## Install

From GitHub:

```bash
dsh plugin --profile web add git+https://github.com/mqnu00/dsh-turn-perf.git
```

From a local checkout while developing:

```bash
dsh plugin --profile web add /absolute/path/to/dsh-turn-perf
```

Reload the Web GUI once after installation. Browser-side changes only appear without a reload when the `pnpm run dev:web` watcher from the DSH checkout is running; Host-side bundle changes generally need a Harness restart. The running strip is Client-side only, so a page reload is enough for it.

## How it works

- **Host** (`index.js`) registers a `turnPerf` session projection unit on `ctx.sessionProjections` (optional: profiles without the registry still boot). The pure fold in `lib/fold.js` groups the same boundaries used by the built-in `sessionStats` unit by turn number:
  - `step/start` → `assistant/message` for model time
  - first non-empty stream delta (surviving in-step retries) for TTFT; the same readings feed the turn's fastest/slowest TTFT
  - first token → assembled message on steps with provider usage for decode time and tokens
  - the same decode readings feed the turn's fastest/slowest step speed
  - `tool/call` → `tool/result` for tool time
- **Client** (`client.js`) injects one entry into the `conversation.chat.assistant-actions` message-action row (beside the built-in token-usage pill and clock) and reads `useProjection('turnPerf')`. No Harness Client package is imported; all colors and fonts come from theme tokens.
- **Running strip** (also in `client.js`, Client-only — no Host restart):
  - a publisher entry in `conversation.composer.dock` renders nothing and folds the Chat snapshot (`legacy.nodes` for settled messages, `legacy.partial` for the open step) into one digest; a single `useChat` selector returns stable JSON so React re-renders only on real change;
  - the built-in running row **declares no slot**, so a module-level DOM presenter takes `[data-chat-running]`'s last element child (the label container) and appends one `.dtp_live` node after it — i.e. to the right of the elapsed time;
  - the presenter runs one `requestAnimationFrame` loop throttled to 200 ms, derives the rate from the character delta over the last 1.6 s, and converts characters to tokens with the ratio calibrated on the last eight settled steps; the exact reading replaces the estimate as soon as the step assembles;
  - a settled reading needs its durable timing (`timing.stepStartTime/firstTokenTime/completedTime`) and a decode window of at least 250 ms, so interrupted steps and 178 ms chunk bursts never fabricate a speed;
  - the usage segment diffs `useProjection('tokenUsage')` (`uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`) against the baseline captured when the turn was first seen, then adds the open step's character estimate; the session total also rides the tooltip;
  - the left half prefers the step's exact reading from the Chat snapshot and otherwise falls back to `useProjection('turnPerf')`'s average of the newest turn (`ttftSampleMs/ttftSamples`, `speedSampleTokens/speedSampleMs` — clean samples the Host persists), so a reconnect never blanks it;
  - the publisher stamps `data-turn-perf-ready="1"` on `<html>` once it has a seat, so "no strip" can be diagnosed in DevTools: a missing attribute means the slot never mounted, a present one means the running row or the Chat snapshot was empty.

The projection keeps the built-in boundaries and the raw turn totals (steps, model/tool time, TTFT, decode time and tokens). The dialog's average rows use the same sample set as their fastest/slowest rows, so an average always sits inside its range: TTFT samples are steps that produced a first token without a retry first; speed samples are steps that report output tokens, decode for at least 500 ms, and did not retry after the first token. The token total and step count stay whole-turn figures, and the TTFT sample row reports how many steps a retry excluded.

The speed windows deliberately leave out sub-500 ms bursts (a chunk burst, not a sustained rate: 79 tokens committing 178 ms after the first token would read as 444 tok/s) and retry-polluted windows (a retry folds its backoff into the time). The raw totals remain in the projection and still match the built-in `sessionStats` unit; the displayed averages use the filtered samples, so retried turns stay interpretable.

The fold retains at most 200 turns in its checkpoint (newest first). Turns with no recorded first token, or with no provider output-token report, simply show no pill. The checkpoint format is versioned; a version bump makes the projection recompute from the session log on the next read instead of trusting an older row.

## Verify

```bash
npm run verify
```

This checks JavaScript syntax, the bundle manifest, the fold (including checkpoint validation), the Client slot registrations, and the running strip's digest, paint, and rate math with a fake module loader and DOM.

The strip's layout can be rendered without a live Session:

```bash
chromium --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=1000,72 \
  --virtual-time-budget=3000 --screenshot=docs/running-strip.png \
  scripts/strip-harness.html
```

To inspect a real session's per-turn numbers without the GUI:

```bash
zstd -dc session.v4.jsonl.zstd > /tmp/session.jsonl
npm run replay -- /tmp/session.jsonl
```

The fold's per-turn totals were cross-checked against the built-in `sessionStats` unit on a real 607-event session: steps, model/tool time, TTFT, decode time and decode tokens matched exactly.

## License

MIT
