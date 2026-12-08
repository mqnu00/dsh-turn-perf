# dsh-turn-perf

[简体中文](README.zh.md) | English

Per-turn performance pill for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI.

DSH's built-in stats bar reports **whole-session** TTFT and decode speed. This plugin adds the same numbers **per conversation turn**, in the message action row beside the built-in token-usage pill and the clock:

- a compact trigger button showing that turn's tok/s (or TTFT when no tokens were reported)
- click it to open the same styled, trigger-anchored detail dialog used by the built-in stats UI, with TTFT, token output speed, output tokens, step/sample counts, model time and tool time
- the dialog also shows that turn's **fastest and slowest TTFTs** (with the step number) and **fastest and slowest step speeds** (with the step number and the token count behind them)

It is a dependency-free, dual-face Cordis bundle: no build step, no runtime package imports.

## Preview

The speed pill sits between "usage" and the clock; clicking it opens the per-turn detail panel:

<img width="835" height="535" alt="image" src="https://github.com/user-attachments/assets/adbd238f-e779-47aa-9b66-a83d9326416a" />


## Install

From GitHub:

```bash
dsh plugin --profile web add git+https://github.com/mqnu00/dsh-turn-perf.git
```

From a local checkout while developing:

```bash
dsh plugin --profile web add /absolute/path/to/dsh-turn-perf
```

Reload the Web GUI once after installation. Browser-side changes only appear without a reload when the `pnpm run dev:web` watcher from the DSH checkout is running; Host-side bundle changes generally need a Harness restart.

## How it works

- **Host** (`index.js`) registers a `turnPerf` session projection unit on `ctx.sessionProjections` (optional: profiles without the registry still boot). The pure fold in `lib/fold.js` groups the same boundaries used by the built-in `sessionStats` unit by turn number:
  - `step/start` → `assistant/message` for model time
  - first non-empty stream delta (surviving in-step retries) for TTFT; the same readings feed the turn's fastest/slowest TTFT
  - first token → assembled message on steps with provider usage for decode time and tokens
  - the same decode readings feed the turn's fastest/slowest step speed
  - `tool/call` → `tool/result` for tool time
- **Client** (`client.js`) injects one entry into the `conversation.chat.assistant-actions` message-action row (beside the built-in token-usage pill and clock) and reads `useProjection('turnPerf')`. No Harness Client package is imported; all colors and fonts come from theme tokens.

The projection keeps the built-in boundaries and the raw turn totals (steps, model/tool time, TTFT, decode time and tokens). The dialog's average rows use the same sample set as their fastest/slowest rows, so an average always sits inside its range: TTFT samples are steps that produced a first token without a retry first; speed samples are steps that report output tokens, decode for at least 500 ms, and did not retry after the first token. The token total and step count stay whole-turn figures, and the TTFT sample row reports how many steps a retry excluded.

The speed windows deliberately leave out sub-500 ms bursts (a chunk burst, not a sustained rate: 79 tokens committing 178 ms after the first token would read as 444 tok/s) and retry-polluted windows (a retry folds its backoff into the time). The raw totals remain in the projection and still match the built-in `sessionStats` unit; the displayed averages use the filtered samples, so retried turns stay interpretable.

The fold retains at most 200 turns in its checkpoint (newest first). Turns with no recorded first token, or with no provider output-token report, simply show no pill. The checkpoint format is versioned; a version bump makes the projection recompute from the session log on the next read instead of trusting an older row.

## Verify

```bash
npm run verify
```

This checks JavaScript syntax, the bundle manifest, the fold (including checkpoint validation), and the Client slot registration with a fake module loader.

To inspect a real session's per-turn numbers without the GUI:

```bash
zstd -dc session.v4.jsonl.zstd > /tmp/session.jsonl
npm run replay -- /tmp/session.jsonl
```

The fold's per-turn totals were cross-checked against the built-in `sessionStats` unit on a real 607-event session: steps, model/tool time, TTFT, decode time and decode tokens matched exactly.

## License

MIT
