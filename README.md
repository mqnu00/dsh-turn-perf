# dsh-turn-perf

[简体中文](README.zh.md) | English

Per-turn performance pill for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI.

DSH's built-in stats bar reports **whole-session** TTFT and decode speed. This plugin adds the same numbers **per conversation turn**, in the message action row beside the built-in token-usage pill and the clock:

- a compact trigger button showing that turn's tok/s (or TTFT when no tokens were reported)
- click it to open the same styled, trigger-anchored detail dialog used by the built-in stats UI, with TTFT, token output speed, output tokens, step/sample counts, model time and tool time

It is a dependency-free, dual-face Cordis bundle: no build step, no runtime package imports.

## Preview

The speed pill sits between "usage" and the clock; clicking it opens the per-turn detail panel:

![Per-turn speed pill and its detail dialog in the DSH Web GUI](https://github.com/user-attachments/assets/38394db3-9d83-4493-bf15-e826abf2ced9)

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
  - first non-empty stream delta (surviving in-step retries) for TTFT
  - first token → assembled message on steps with provider usage for decode time and tokens
  - `tool/call` → `tool/result` for tool time
- **Client** (`client.js`) injects one entry into the `conversation.chat.assistant-actions` message-action row (beside the built-in token-usage pill and clock) and reads `useProjection('turnPerf')`. No Harness Client package is imported; all colors and fonts come from theme tokens.

Throughput is `decodeTokens / (decodeMs / 1000)`, i.e. the same definition the built-in stats bar uses. Values are a whole-log projection, so paging and compaction do not change them; they survive a restart through the projection checkpoint cache.

The fold retains at most 200 turns in its checkpoint (newest first). Turns with no recorded first token, or with no provider output-token report, simply show no pill.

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
