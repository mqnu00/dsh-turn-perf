# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Versions are listed newest first. Skipped numbers are explained under
[Version numbering](#version-numbering). Each heading links to the release commit range, because
this project publishes to npm without git tags.

## [0.8.1] - 2026-12-11

### Fixed

- **The running strip's usage counted output tokens only.** `turnPerf`'s `decodeTokens` is an
  output-only sum, so a turn reading `22.9k` was hiding the ~1M cache reads behind it. The
  segment now reports the turn's billed total — uncached input + cache read + cache write +
  output — and the tooltip breaks it into its four parts beside the session total.
- Input and cache traffic is not published per turn anywhere (`tokenUsage` carries session
  totals only, and per-step usage records live on message rows a tool-only step never
  surfaces), so the presenter keeps a **baseline delta**: it records the session totals the
  first time it sees the turn and subtracts them from every later reading, then adds the open
  step's character estimate to the output part. The baseline rides `sessionStorage` per
  Session, so a reload keeps counting; a page opened after the turn started has no earlier
  baseline and the tooltip says so. Bucket deltas clamp at zero, because a compaction
  replacement can shrink a total mid-turn.
- Without a `tokenUsage` seat the segment falls back to the previous output-only count instead
  of blanking.

## [0.8.0] - 2026-12-11

### Added

- **A usage segment in the running strip**: how many output tokens the turn has produced so
  far, ticking live while the step streams. Settled steps contribute the projection's
  `decodeTokens`, the open step its character estimate, and the unit picks itself
  (`940`, `1.2k`, `12.4k`, `155k`, `1.28m`).
- The tooltip carries the exact turn figure, how much of it is the open step's estimate, and
  the session total from `useProjection('tokenUsage')`.

### Changed

- `turnAverageOf` became `turnStatsOf`: it returns the row's settled token sum beside the
  clean-sample average, because both halves of the strip read the same row.

## [0.7.1] - 2026-12-09

### Added

- **A performance strip beside the built-in running clock** (`深度求索中，用时 …`). The row
  declares no slot, so a module-level presenter appends one strip after its label:
  - the last settled step's exact TTFT and decode speed;
  - when that reading is unavailable, the newest `turnPerf` row's clean-sample average
    (`本轮 首字 …`), so the left half never goes blank after a reconnect;
  - the open step's live speed, estimated from streamed characters over a 1.6 s sliding
    window and calibrated against the last eight settled steps, marked `~`.
- A stalled stream decays to zero and the live half leaves the row rather than reading
  `~0.0 tok/s`.
- `publish-ready` marker (`data-turn-perf-ready` on `<html>`) so a missing strip can be
  diagnosed from DevTools.

### Fixed

- The left half no longer disappears while a turn streams: a step's first-token time lives in
  `finalNode.timing`, a client-observed value that a reconnect wipes, which used to blank the
  whole segment.

### Docs

- `scripts/strip-harness.html` renders the strip offline in a headless browser, and
  `docs/running-strip*.png` record the harness render plus real captures.

## [0.6.0] - 2026-12-08

### Changed

- The dialog's average rows use the same clean sample set as their fastest/slowest rows, so an
  average always sits inside its own range: a retry-polluted TTFT or decode window no longer
  pulls the average outside the extremes. Step counts and token totals stay whole-turn
  figures, and the TTFT row reports how many steps a retry excluded.

## [0.5.0] - 2026-12-08

### Added

- **Fastest and slowest TTFT** (with the step number) and **fastest and slowest step speed**
  (with the step number and the token count behind it) in the detail dialog.
- Speed samples require a decode window of at least 500 ms, so a chunk burst — 79 tokens
  committing 178 ms after the first token, i.e. 444 tok/s — never becomes a recorded extreme.

## [0.3.2] - 2026-12-03

### Fixed

- The per-turn pill stays mounted across a Web reconnect: a briefly absent projection value no
  longer crashes the component while the built-in actions keep rendering.

## [0.3.1] - 2026-12-02

### Fixed

- The pill is placed by an anchored portal between the usage pill and the clock, so it no
  longer overflows the action row on narrow windows.

## [0.3.0] - 2026-12-02

### Changed

- The speed pill moved from the turn-tail slot into the message action row, beside the built-in
  token-usage pill and the clock.

## [0.2.1] - 2026-12-02

### Fixed

- The detail dialog uses its own locale labels instead of reusing trigger strings, so row
  captions no longer read like button labels.

## [0.2.0] - 2026-12-02

### Added

- **Click-to-expand detail dialog** in the same visual language as the built-in stats dialog:
  a compact trigger, a portaled panel above it, and TTFT / output speed / tokens / step and
  sample counts / model and tool time rows.

## [0.1.1] - 2026-12-02

### Fixed

- The `conversation.chat.turnTail` owner passes a `TurnLocation` object rather than a number;
  the pill now resolves the turn from either shape.

## [0.1.0] - 2026-12-02

### Added

- First release: the `turnPerf` session projection (per-turn TTFT, decode time, output tokens,
  model and tool time, folded from committed session events) and a compact per-turn pill in the
  chat with the turn's tok/s.
- The fold retains at most 200 turns, mirrors the built-in `sessionStats` boundaries, and its
  checkpoint format is versioned; a version bump recomputes from the session log.
- `npm run verify` (syntax, bundle manifest, fold, slot registration) and
  `npm run replay -- <session.jsonl>` for inspecting a real session without the GUI.

## Version numbering

- **0.4.x never existed.** The fastest/slowest work landed in one release as 0.5.0.
- **0.7.0 was never tagged.** The running strip was bumped to 0.7.0 in the working tree, then
  to 0.7.1 after a late rename before its first commit, so the first published build of the
  feature is 0.7.1.

[0.8.1]: https://github.com/mqnu00/dsh-turn-perf/compare/f4c8972...51a0031
[0.8.0]: https://github.com/mqnu00/dsh-turn-perf/compare/8477d29...f4c8972
[0.7.1]: https://github.com/mqnu00/dsh-turn-perf/compare/80c23e9...8477d29
[0.6.0]: https://github.com/mqnu00/dsh-turn-perf/compare/80f13fd...80c23e9
[0.5.0]: https://github.com/mqnu00/dsh-turn-perf/compare/deb03a9...80f13fd
[0.3.2]: https://github.com/mqnu00/dsh-turn-perf/compare/d1b28b6...deb03a9
[0.3.1]: https://github.com/mqnu00/dsh-turn-perf/compare/e3ed26e...d1b28b6
[0.3.0]: https://github.com/mqnu00/dsh-turn-perf/compare/bee8fce...e3ed26e
[0.2.1]: https://github.com/mqnu00/dsh-turn-perf/compare/89fc8e7...bee8fce
[0.2.0]: https://github.com/mqnu00/dsh-turn-perf/compare/ec94f4d...89fc8e7
[0.1.1]: https://github.com/mqnu00/dsh-turn-perf/compare/5cea8f2...ec94f4d
[0.1.0]: https://github.com/mqnu00/dsh-turn-perf/commit/5cea8f2
