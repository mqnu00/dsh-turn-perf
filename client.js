/**
 * Client half of dsh-turn-perf — a per-turn performance pill in the Web GUI.
 *
 * Hand-written browser module (no build step): registers one entry into the
 * `conversation.chat.assistant-actions` list slot, i.e. the message action row
 * beside the built-in token-usage pill and the clock. The owning Turn is
 * resolved from the finalized message id. Clicking opens a trigger-anchored dialog with the same visual
 * language and placement behavior as the built-in stats/detail dialog:
 * a compact trigger button, a portaled panel above it, a title + rule, and a
 * two-column dl of label/value rows. Values come from the `turnPerf` session
 * projection via the standard `useProjection` seat.
 *
 * The same module also feeds the built-in running row ("深度求索中，用时 4分16秒
 * ···"): a publisher entry in the composer dock reads the newest settled step
 * and the open step's streamed characters from the Chat snapshot, and a DOM
 * presenter appends one strip to the right of that row's label — the running
 * row itself declares no slot.
 *
 * No Harness Client package is imported; every color, radius, and font comes
 * from a theme token (with a neutral fallback).
 */
window.__ModuleLoader__.load({
	id: 'dsh-turn-perf',
	factory(require) {
		const React = require('react');
		const ReactDOM = require('react-dom');
		const { createElement: h, useState, useRef, useLayoutEffect, useEffect } = React;
		const NS = 'turnPerf';

		const zh = {
			label: '本轮性能',
			trigger: '本轮 {tps} tok/s',
			triggerTtft: '本轮首字 {value}',
			ttft: '首字时间（平均）',
			fastestTtft: '最快首字时间',
			slowestTtft: '最慢首字时间',
			ttftRangeValue: '{value}（第 {step} 步）',
			speedLabel: 'Token 输出速度',
			fastest: '最快输出速度',
			slowest: '最慢输出速度',
			rangeValue: '{tps} tok/s（第 {step} 步 · {count} tok）',
			tokensLabel: '输出 token',
			stepsLabel: '步数',
			samplesLabel: '首字样本数',
			samplesWithRetry: '{count} 步（另 {retried} 步因重试未计入）',
			speed: '{tps} tok/s',
			tokens: '{count} tok',
			steps: '{count} 步',
			samples: '{count} 个样本',
			modelTime: '模型时间',
			toolTime: '工具时间',
			livePrev: '上一步',
			liveNow: '本步',
			liveTurn: '本轮',
			liveTtft: '首字 {value}',
			liveSpeed: '{tps} tok/s',
			liveNowSpeed: '~{tps} tok/s',
			liveTokens: '{count} tok 输出',
			liveUsage: '用量 {value} tok',
			liveUsageTip: '本轮用量 {total} tok = 未缓存输入 {input} + 缓存读 {cacheRead} + 缓存写 {cacheWrite} + 输出 {output}（输出含本步实时估算 {live}）· 会话累计 {session} tok',
			liveUsageTipOutputOnly: '本轮用量 {total} tok（只统计输出：本回合开始前页面未打开，拿不到输入/缓存的基线）· 会话累计 {session} tok',
			liveUsagePartial: '注意：本回合开始之后页面才打开，输入/缓存只从那时起算',
			liveDecode: '解码 {value}',
			livePrevTip: '上一步（第 {step} 步）：{detail}',
			liveTurnTip: '本轮平均（{steps} 个样本）：{detail}（上一步的逐字时间戳只有亲眼看过那一步的流才在浏览器里，重连后读不到，所以这里退回本轮平均）',
			liveNowTip: '本步：~{tps} tok/s 是流式字符折算的实时估算（{ratio} 字符/token），提供方用量要等该步结束才到',
		};
		const en = {
			label: 'Turn performance',
			trigger: 'Turn {tps} tok/s',
			triggerTtft: 'Turn TTFT {value}',
			ttft: 'Avg time to first token',
			fastestTtft: 'Fastest TTFT',
			slowestTtft: 'Slowest TTFT',
			ttftRangeValue: '{value} (step {step})',
			speedLabel: 'Output speed',
			fastest: 'Fastest output speed',
			slowest: 'Slowest output speed',
			rangeValue: '{tps} tok/s (step {step} · {count} tok)',
			tokensLabel: 'Output tokens',
			stepsLabel: 'Steps',
			samplesLabel: 'TTFT samples',
			samplesWithRetry: '{count} steps (+{retried} retried excluded)',
			speed: '{tps} tok/s',
			tokens: '{count} tok',
			steps: '{count} steps',
			samples: '{count} samples',
			modelTime: 'Model time',
			toolTime: 'Tool time',
			livePrev: 'Last step',
			liveNow: 'This step',
			liveTurn: 'This turn',
			liveTtft: 'TTFT {value}',
			liveSpeed: '{tps} tok/s',
			liveNowSpeed: '~{tps} tok/s',
			liveTokens: '{count} tok out',
			liveUsage: 'Usage {value} tok',
			liveUsageTip: 'This turn: {total} tok = {input} uncached input + {cacheRead} cache read + {cacheWrite} cache write + {output} output (output includes {live} estimated for the open step) · {session} tok this session',
			liveUsageTipOutputOnly: 'This turn: {total} tok, output only — the page was not open when the turn started, so there is no input/cache baseline · {session} tok this session',
			liveUsagePartial: 'Note: the page opened after this turn started, so input and cache are counted from that point on',
			liveDecode: 'decode {value}',
			livePrevTip: 'Previous step (step {step}): {detail}',
			liveTurnTip: "This turn's average ({steps} samples): {detail} (a step's first-token timestamp only exists in a browser that watched that step stream, so it falls back to the turn average after a reconnect)",
			liveNowTip: 'This step: ~{tps} tok/s is a live estimate from streamed characters ({ratio} chars/token); provider usage lands when the step ends',
		};

		/** Compact duration for the trigger; the dialog shows the same precision. */
		function formatDuration(ms) {
			if (!Number.isFinite(ms) || ms <= 0) return '0ms';
			return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
		}

		/** Exact-ish integer grouping for token counts in the dialog. */
		function formatExact(value) {
			return Math.round(Number.isFinite(value) ? value : 0).toLocaleString('en-US');
		}

		/** Compact token count with a unit: 940, 1.2k, 12.4k, 155k, 1.28m. */
		function formatCompactTokens(value) {
			if (!Number.isFinite(value) || value <= 0) return '0';
			const rounded = Math.round(value);
			if (rounded < 1000) return String(rounded);
			if (rounded < 10000) return `${(rounded / 1000).toFixed(1)}k`;
			if (rounded < 100000) return `${(rounded / 1000).toFixed(1)}k`;
			if (rounded < 1000000) return `${Math.round(rounded / 1000)}k`;
			return `${(rounded / 1000000).toFixed(rounded >= 10000000 ? 1 : 2)}m`;
		}

		/** Compact throughput; one decimal is enough below 100 tok/s. */
		function formatTps(value) {
			if (!Number.isFinite(value)) return '0';
			return value >= 100 ? String(Math.round(value)) : value.toFixed(1);
		}

		/** The turnTail slot owner supplies a TurnLocation object (`.turn` is the id). */
		function turnIdOf(turn) {
			if (typeof turn === 'number') return turn;
			if (turn !== null && typeof turn === 'object' && typeof turn.turn === 'number') return turn.turn;
			return undefined;
		}

		// ─── Running-row strip ───────────────────────────────────────────────────
		// The built-in "深度求索中，用时 …" row declares no slot, so this plugin
		// keeps one DOM presenter that appends a strip beside its label, plus a
		// publisher that feeds it from the Chat snapshot. A settled step gives
		// exact numbers (its timing and provider usage are durable); the open step
		// only exposes streamed characters, so its rate is an estimate and is
		// marked with "~". Everything here is browser-only: the presenter starts
		// its own animation-frame loop and the Node tests call the painters.

		/** Gap between two strip paints (ms): five DOM updates per second. */
		const STRIP_PAINT_MS = 200;
		/** Sliding window one live rate is measured over. */
		const STRIP_WINDOW_MS = 1600;
		/** Shortest span a live rate needs before it is a rate, not a rounding gap. */
		const STRIP_MIN_SPAN_MS = 500;
		/** Decode window a settled step needs before its rate is shown (chunk bursts read as spikes). */
		const STRIP_MIN_DECODE_MS = 250;
		/** Fallback characters per output token when no settled step can calibrate it. */
		const STRIP_CHARS_PER_TOKEN = 2.5;
		/** Bounds of the calibrated characters-per-token ratio. */
		const STRIP_CHARS_PER_TOKEN_MIN = 1.2;
		const STRIP_CHARS_PER_TOKEN_MAX = 6;
		/** Settled steps that calibrate characters per output token. */
		const STRIP_CALIBRATION_STEPS = 8;

		/** Provider-reported completion tokens, guarded like the Host fold. */
		function outputTokensOf(usage) {
			const value = usage?.outputTokens;
			return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
		}

		/** Streamed characters of one Assistant block list: reasoning, text, Tool arguments. */
		function blockChars(blocks) {
			if (!Array.isArray(blocks)) return 0;
			let chars = 0;
			for (const block of blocks) {
				if (block === null || typeof block !== 'object') continue;
				if (typeof block.text === 'string') chars += block.text.length;
				else if (typeof block.argsRaw === 'string') chars += block.argsRaw.length;
			}
			return chars;
		}

		/**
		 * One settled Assistant node as an exact step reading.
		 * @param {object} node - a finalized `legacy.nodes` entry.
		 * @returns {object | null} the reading, or null without step timing.
		 */
		function settledReading(node) {
			const timing = node?.timing;
			if (timing === null || typeof timing !== 'object') return null;
			const startTime = timing.stepStartTime;
			const firstTokenTime = timing.firstTokenTime;
			if (typeof startTime !== 'number' || typeof firstTokenTime !== 'number') return null;
			if (!Number.isFinite(startTime) || !Number.isFinite(firstTokenTime)) return null;
			const completedTime = timing.completedTime;
			const decodeMs = typeof completedTime === 'number' && Number.isFinite(completedTime)
				? Math.max(0, completedTime - firstTokenTime)
				: null;
			const tokens = outputTokensOf(node.usage);
			return {
				turn: typeof node.turn === 'number' ? node.turn : null,
				step: typeof node.step === 'number' ? node.step : null,
				ttftMs: Math.max(0, firstTokenTime - startTime),
				decodeMs: decodeMs ?? 0,
				tokens: tokens ?? 0,
				chars: blockChars(node.blocks),
				tps: tokens !== null && decodeMs !== null && decodeMs >= STRIP_MIN_DECODE_MS
					? tokens / (decodeMs / 1000)
					: null,
			};
		}

		/** Newest settled Assistant reading: the step before the one being streamed. */
		function previousReading(nodes) {
			if (!Array.isArray(nodes)) return null;
			for (let index = nodes.length - 1; index >= 0; index -= 1) {
				if (nodes[index]?.kind !== 'assistant') continue;
				const reading = settledReading(nodes[index]);
				if (reading !== null) return reading;
			}
			return null;
		}

		/**
		 * Characters per output token, calibrated on the newest settled steps that
		 * reported usage. The provider bills reasoning, text, and Tool arguments as
		 * output tokens, so the same block list is measured on both sides.
		 * @param {Array} nodes - finalized Chat nodes.
		 * @returns {number} a bounded ratio.
		 */
		function charsPerToken(nodes) {
			if (!Array.isArray(nodes)) return STRIP_CHARS_PER_TOKEN;
			let chars = 0;
			let tokens = 0;
			let used = 0;
			for (let index = nodes.length - 1; index >= 0 && used < STRIP_CALIBRATION_STEPS; index -= 1) {
				const node = nodes[index];
				if (node?.kind !== 'assistant') continue;
				const reading = settledReading(node);
				if (reading === null || reading.tokens <= 0 || reading.chars <= 0) continue;
				chars += reading.chars;
				tokens += reading.tokens;
				used += 1;
			}
			if (tokens <= 0) return STRIP_CHARS_PER_TOKEN;
			const ratio = chars / tokens;
			if (!Number.isFinite(ratio) || ratio <= 0) return STRIP_CHARS_PER_TOKEN;
			return Math.min(Math.max(ratio, STRIP_CHARS_PER_TOKEN_MIN), STRIP_CHARS_PER_TOKEN_MAX);
		}

		/**
		 * Everything the running strip shows, read from one Chat snapshot.
		 * @param {object} snapshot - Chat snapshot (`legacy` carries nodes + the live blocks).
		 * @returns {object} previous reading, live step, and the calibration ratio.
		 */
		function stripDigest(snapshot) {
			const legacy = snapshot?.legacy;
			const settled = settledDigest(Array.isArray(legacy?.nodes) ? legacy.nodes : NO_NODES);
			return {
				prev: settled.prev,
				live: liveStepOf(legacy?.partial),
				charsPerToken: settled.charsPerToken,
			};
		}

		/** Shared empty node list, so the settled memo keeps hitting on empty snapshots. */
		const NO_NODES = [];

		/** The open step's streamed characters, or null while no step streams. */
		function liveStepOf(partial) {
			if (partial === null || typeof partial !== 'object') return null;
			return {
				turn: typeof partial.turn === 'number' ? partial.turn : null,
				step: typeof partial.step === 'number' ? partial.step : null,
				chars: blockChars(partial.blocks),
			};
		}

		/** Cached settled half of the digest: only a settling message changes it. */
		let settledMemo = { nodes: null, value: { prev: null, charsPerToken: STRIP_CHARS_PER_TOKEN } };

		/**
		 * Settled half of the digest for one node list. The Chat builder rebuilds
		 * `nodes` only when a message settles, so this scan rides that identity
		 * instead of every streamed frame.
		 * @param {Array} nodes - finalized Chat nodes.
		 * @returns {object} the newest settled reading and the calibration ratio.
		 */
		function settledDigest(nodes) {
			if (nodes === settledMemo.nodes) return settledMemo.value;
			settledMemo = { nodes, value: { prev: previousReading(nodes), charsPerToken: charsPerToken(nodes) } };
			return settledMemo.value;
		}

		/** Last digest handed to the selector, keyed by the snapshot arrays it came from. */
		let digestMemo = { nodes: null, blocks: null, json: '', value: null };

		/**
		 * Digest as JSON, so one `useChat` selector re-renders only on real change.
		 * @param {object} snapshot - Chat snapshot.
		 * @returns {string} stable JSON for equal snapshots.
		 */
		function stripDigestJson(snapshot) {
			const legacy = snapshot?.legacy;
			const nodes = Array.isArray(legacy?.nodes) ? legacy.nodes : NO_NODES;
			const blocks = legacy?.partial?.blocks ?? null;
			if (nodes === digestMemo.nodes && blocks === digestMemo.blocks) return digestMemo.json;
			const value = stripDigest(snapshot);
			digestMemo = { nodes, blocks, json: JSON.stringify(value), value };
			return digestMemo.json;
		}

		/** Parsed digest for JSON produced by {@link stripDigestJson}. */
		function stripDigestOf(json) {
			return json === digestMemo.json ? digestMemo.value : JSON.parse(json);
		}

		/** Publisher → presenter hand-off: digest, turn stats, session tokens, translate face. */
		const stripFeed = { digest: null, average: null, sessionUsage: null, sessionId: null, t: null };

		/** Session-total bucket names and the sessionStorage key of the turn baseline. */
		const USAGE_BUCKETS = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'];
		const USAGE_STORE_PREFIX = 'dsh-turn-perf:usage:';

		/** Sum of the billed buckets of one usage record (input + cache traffic + output). */
		function billedOf(usage) {
			if (usage === null || typeof usage !== 'object') return 0;
			let total = 0;
			for (const key of USAGE_BUCKETS) {
				const value = usage[key];
				if (typeof value === 'number' && Number.isFinite(value) && value > 0) total += value;
			}
			return total;
		}

		/**
		 * The turn's usage baseline: the session totals captured when the turn was
		 * first seen. The delta to *now* is the turn's own billed usage, which is
		 * the only way to count input and cache traffic per turn — the `turnPerf`
		 * projection keeps output tokens only, and the client-visible steps miss
		 * every step whose message never became a visible row.
		 * @type {{turn: number | null, usage: object | null}}
		 */
		let usageBaseline = { turn: null, usage: null };

		/**
		 * Remember (and persist) the baseline for one turn.
		 * @param {number} turn - the turn being streamed.
		 * @param {object} usage - session totals at first sight.
		 * @param {string | null} sessionId - Session identity for the reload path.
		 * @param {boolean} partial - true when the turn had already settled steps.
		 */
		function rememberBaseline(turn, usage, sessionId, partial = false) {
			usageBaseline = { turn, usage: { ...usage }, partial };
			if (typeof sessionStorage === 'undefined' || sessionId === null || sessionId === undefined) return;
			try {
				sessionStorage.setItem(`${USAGE_STORE_PREFIX}${sessionId}`, JSON.stringify(usageBaseline));
			} catch {
				// Storage is best-effort: a denied quota only costs the reload path.
			}
		}

		/** Restore a persisted baseline for this session, if it belongs to `turn`. */
		function restoreBaseline(turn, sessionId) {
			if (usageBaseline.turn === turn && usageBaseline.usage !== null) return;
			if (typeof sessionStorage === 'undefined' || sessionId === null || sessionId === undefined) return;
			try {
				const raw = sessionStorage.getItem(`${USAGE_STORE_PREFIX}${sessionId}`);
				if (raw === null) return;
				const stored = JSON.parse(raw);
				if (stored?.turn === turn && stored.usage !== null && typeof stored.usage === 'object') {
					usageBaseline = { turn, usage: stored.usage };
				}
			} catch {
				// A malformed row just means no baseline.
			}
		}

		/**
		 * The running turn's billed usage: session totals now minus the baseline,
		 * clamped per bucket because a compaction replacement can shrink a total
		 * mid-turn.
		 * @param {number | null} turn - the turn being streamed.
		 * @param {object | null} usage - current session totals.
		 * @param {boolean} [partial] - true when the turn already has settled steps.
		 * @returns {{total: number, parts: object, partial: boolean} | null} null without a baseline.
		 */
		function turnUsageOf(turn, usage, partial = false) {
			if (turn === null || usage === null || usage === undefined) return null;
			restoreBaseline(turn, stripFeed.sessionId);
			if (usageBaseline.turn !== turn || usageBaseline.usage === null) {
				rememberBaseline(turn, usage, stripFeed.sessionId, partial);
				const parts = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
				return { total: 0, parts, partial };
			}
			const parts = {};
			for (const key of USAGE_BUCKETS) {
				const now = typeof usage[key] === 'number' && Number.isFinite(usage[key]) ? usage[key] : 0;
				const base = typeof usageBaseline.usage[key] === 'number' ? usageBaseline.usage[key] : 0;
				parts[key] = Math.max(0, now - base);
			}
			return { total: billedOf(parts), parts, partial: usageBaseline.partial === true };
		}

		/**
		 * The newest turn the projection serves: its clean-sample average (the
		 * durable fallback for the left half) and its settled output tokens (the
		 * base of the running usage count).
		 *
		 * A step's first-token time only exists in the browser that watched it
		 * stream (`finalNode.timing` is a client-observed value), so after a
		 * reconnect every settled step reads as untimed and the exact reading
		 * disappears — the projection keeps the average and the token sum on the
		 * Host.
		 * @param {object | undefined} projection - `turnPerf` value.
		 * @returns {object | null} `{turn, ttftMs, tps, steps, tokens}` or null.
		 */
		function turnStatsOf(projection) {
			const rows = projection?.turns;
			if (!Array.isArray(rows)) return null;
			for (let index = rows.length - 1; index >= 0; index -= 1) {
				const row = rows[index];
				if (row === null || typeof row !== 'object') continue;
				const ttftMs = typeof row.ttftSampleMs === 'number' && row.ttftSamples > 0
					? row.ttftSampleMs / row.ttftSamples
					: null;
				const tps = typeof row.speedSampleMs === 'number' && row.speedSamples > 0 && row.speedSampleMs > 0
					? row.speedSampleTokens / (row.speedSampleMs / 1000)
					: null;
				const tokens = typeof row.decodeTokens === 'number' && row.decodeTokens > 0 ? row.decodeTokens : null;
				if (ttftMs === null && tps === null && tokens === null) continue;
				return {
					turn: typeof row.turn === 'number' ? row.turn : null,
					ttftMs,
					tps,
					steps: row.ttftSamples ?? 0,
					tokens,
				};
			}
			return null;
		}

		/**
		 * The `tokenUsage` face as a four-bucket record, or null when the session
		 * reports nothing yet. Kept whole: the turn's delta needs each bucket.
		 * @param {object | undefined} usage - `turnPerf`'s sibling projection value.
		 * @returns {object | null} `{uncachedInputTokens, cacheReadTokens, cacheWriteTokens, outputTokens}`.
		 */
		function usageTotalOf(usage) {
			if (usage === null || typeof usage !== 'object') return null;
			const record = {};
			for (const key of USAGE_BUCKETS) {
				const value = usage[key];
				record[key] = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
			}
			return billedOf(record) > 0 ? record : null;
		}

		/** Live-rate series of the open step (one running row exists at a time). */
		const stripSeries = { key: '', samples: [], rate: null };

		/** Drop the series: the open step changed, stopped, or rewound. */
		function resetStripSeries() {
			stripSeries.key = '';
			stripSeries.samples = [];
			stripSeries.rate = null;
		}

		/**
		 * Push one character sample and return the smoothed tok/s of the open step.
		 * @param {object | null} live - live step from the digest.
		 * @param {number} ratio - characters per output token.
		 * @param {number} now - frame timestamp (ms).
		 * @returns {number | null} tok/s, or null while the window is too short.
		 */
		function sampleStripRate(live, ratio, now) {
			if (live === null || live.chars <= 0) {
				resetStripSeries();
				return null;
			}
			const key = `${live.turn}:${live.step}`;
			if (key !== stripSeries.key) {
				stripSeries.key = key;
				stripSeries.samples = [];
				stripSeries.rate = null;
			}
			const samples = stripSeries.samples;
			const previous = samples[samples.length - 1];
			// A block-end replaces streamed text with its normalized form, which
			// can shrink the count; start over instead of reading a negative delta.
			if (previous !== undefined && live.chars < previous.chars) samples.length = 0;
			samples.push({ at: now, chars: live.chars });
			const floor = now - STRIP_WINDOW_MS;
			while (samples.length > 2 && samples[0].at < floor) samples.shift();
			const first = samples[0];
			const last = samples[samples.length - 1];
			const span = last.at - first.at;
			if (samples.length < 2 || span < STRIP_MIN_SPAN_MS) return stripSeries.rate;
			const rate = Math.max(0, last.chars - first.chars) / (span / 1000) / ratio;
			if (!Number.isFinite(rate)) return stripSeries.rate;
			stripSeries.rate = stripSeries.rate === null ? rate : stripSeries.rate * 0.6 + rate * 0.4;
			return stripSeries.rate;
		}

		/** "首字 1.62s · 61.3 tok/s" with whichever half the reading reported. */
		function formatReading(tr, reading) {
			const parts = [];
			if (Number.isFinite(reading.ttftMs)) parts.push(tr('liveTtft', { value: formatDuration(reading.ttftMs) }));
			if (reading.tps !== null && Number.isFinite(reading.tps)) parts.push(tr('liveSpeed', { tps: formatTps(reading.tps) }));
			return parts.join(' · ');
		}

		/** "上一步 首字 1.62s · 61.3 tok/s" for the step that just settled. */
		function formatPrevious(tr, prev) {
			const detail = formatReading(tr, prev);
			return detail === '' ? '' : `${tr('livePrev')} ${detail}`;
		}

		/**
		 * Third segment: output tokens this turn has produced so far. Settled steps
		 * come from the projection; the open step is the same character estimate
		 * the live rate uses, so the count climbs while it streams and snaps to the
		 * provider's number when the step assembles.
		 * @param {Function} tr - translate face.
		 * @param {object} digest - Chat digest for this paint.
		 * @param {object | null} stats - turn stats from the projection.
		 * @returns {{text: string, turnTokens: number | null, liveTokens: number, sessionTokens: number, billed: object | null}} segment.
		 */
		function formatUsage(tr, digest, stats) {
			const liveChars = digest.live === null ? 0 : digest.live.chars;
			const liveTokens = liveChars > 0 && digest.charsPerToken > 0 ? liveChars / digest.charsPerToken : 0;
			const turn = digest.live !== null && digest.live.turn !== null
				? digest.live.turn
				: stats !== null ? stats.turn : null;
			const billed = turnUsageOf(turn, stripFeed.sessionUsage, stats !== null && stats.turn === turn && (stats.tokens ?? 0) > 0);
			const sessionTokens = billedOf(stripFeed.sessionUsage);
			if (billed === null) {
				// No token-usage projection: fall back to the output-only count.
				const sameTurn = stats !== null && digest.live !== null && stats.turn === digest.live.turn;
				let turnTokens = stats === null ? null : stats.tokens;
				if (liveTokens > 0) turnTokens = sameTurn || turnTokens === null ? (turnTokens ?? 0) + liveTokens : liveTokens;
				return {
					text: turnTokens === null || turnTokens <= 0 ? '' : tr('liveUsage', { value: formatCompactTokens(turnTokens) }),
					turnTokens,
					liveTokens,
					sessionTokens,
					billed: null,
					partial: false,
				};
			}
			const total = billed.total + liveTokens;
			const parts = { ...billed.parts, outputTokens: billed.parts.outputTokens + liveTokens };
			return {
				text: total <= 0 ? '' : tr('liveUsage', { value: formatCompactTokens(total) }),
				turnTokens: total,
				liveTokens,
				sessionTokens,
				billed: parts,
				partial: billed.partial === true,
			};
		}

		/** "本轮 首字 2.4s · 126 tok/s" when that step's timestamps are unavailable. */
		function formatTurnAverage(tr, average) {
			const detail = formatReading(tr, average);
			return detail === '' ? '' : `${tr('liveTurn')} ${detail}`;
		}

		/**
		 * Multi-line tooltip: which step the left reading came from, why it may be a
		 * turn average, and what "~" means.
		 * @param {Function} tr - translate face.
		 * @param {object} state - prev/prevText/average/averageText/rate/ratio.
		 * @returns {string} title text.
		 */
		function formatStripTitle(tr, state) {
			const lines = [];
			const prev = state.prev;
			if (state.prevText !== '' && prev !== null) {
				const detail = [
					formatReading(tr, prev),
					prev.tokens > 0 ? tr('liveTokens', { count: formatExact(prev.tokens) }) : null,
					prev.decodeMs > 0 ? tr('liveDecode', { value: formatDuration(prev.decodeMs) }) : null,
				].filter((part) => part !== null && part !== '').join(' · ');
				lines.push(tr('livePrevTip', { step: prev.step ?? '?', detail }));
			}
			if (state.averageText !== '' && state.average !== null) {
				lines.push(tr('liveTurnTip', { steps: state.average.steps, detail: formatReading(tr, state.average) }));
			}
			if (state.rate !== null) lines.push(tr('liveNowTip', { tps: formatTps(state.rate), ratio: state.ratio.toFixed(1) }));
			if (state.usage !== undefined && state.usage.text !== '') {
				const usage = state.usage;
				const session = usage.sessionTokens > 0 ? formatExact(usage.sessionTokens) : '-';
				const live = formatExact(Math.round(usage.liveTokens ?? 0));
				if (usage.billed !== null && usage.billed !== undefined) {
					lines.push(tr('liveUsageTip', {
						total: formatExact(Math.round(usage.turnTokens ?? 0)),
						input: formatExact(usage.billed.uncachedInputTokens),
						cacheRead: formatExact(usage.billed.cacheReadTokens),
						cacheWrite: formatExact(usage.billed.cacheWriteTokens),
						output: formatExact(Math.round(usage.billed.outputTokens)),
						live,
						session,
					}));
				} else {
					lines.push(tr('liveUsageTipOutputOnly', {
						total: formatExact(Math.round(usage.turnTokens ?? 0)),
						session,
					}));
				}
				if (usage.partial === true) lines.push(tr('liveUsagePartial'));
			}
			return lines.join('\n');
		}

		/** The running row's label container — the built-in row is the only anchor. */
		function runningLabelContent() {
			if (typeof document === 'undefined') return null;
			const running = document.querySelector('[data-chat-running]');
			const content = running?.lastElementChild;
			return content ?? null;
		}

		/** DOM parts of the single strip, built on first paint. */
		const stripParts = { root: null, prev: null, sep: null, now: null, sep2: null, usage: null };

		/** Build (once) and attach the strip to the running label. */
		function attachStrip(content) {
			if (stripParts.root === null) {
				const root = document.createElement('span');
				root.className = 'dtp_live';
				root.setAttribute('data-turn-perf-live', '');
				const make = (className, text) => {
					const node = document.createElement('span');
					node.className = className;
					if (text !== undefined) node.textContent = text;
					root.appendChild(node);
					return node;
				};
				stripParts.root = root;
				stripParts.prev = make('dtp_liveSeg');
				stripParts.sep = make('dtp_liveSep', '·');
				stripParts.now = make('dtp_liveSeg');
				stripParts.sep2 = make('dtp_liveSep', '·');
				stripParts.usage = make('dtp_liveSeg dtp_liveUsage');
			}
			if (stripParts.root.parentNode !== content) content.appendChild(stripParts.root);
			return stripParts;
		}

		/** Take the strip off screen (the running row ended or has nothing to show). */
		function detachStrip() {
			const root = stripParts.root;
			if (root !== null && root.parentNode !== null) root.parentNode.removeChild(root);
		}

		/**
		 * Paint one frame of the running strip.
		 * @param {number} now - frame timestamp (ms).
		 * @returns {boolean} whether anything is on screen.
		 */
		function paintStrip(now) {
			const content = runningLabelContent();
			const digest = stripFeed.digest;
			if (content === null || digest === null) {
				resetStripSeries();
				detachStrip();
				return false;
			}
			const tr = typeof stripFeed.t === 'function' ? stripFeed.t : fallbackTranslate;
			const rate = sampleStripRate(digest.live, digest.charsPerToken, now);
			const prev = digest.prev;
			const average = stripFeed.average;
			const prevText = prev === null ? '' : formatPrevious(tr, prev);
			// The left half never goes blank while a turn runs: without the exact
			// per-step reading the durable turn average stands in for it.
			const averageText = prevText === '' && average !== null ? formatTurnAverage(tr, average) : '';
			const leftText = prevText !== '' ? prevText : averageText;
			// A stalled stream decays to zero; a "~0.0 tok/s" tail would read as a
			// defect, so the live half simply leaves the row instead.
			const nowText = rate === null || rate < 0.1
				? ''
				: `${tr('liveNow')} ${tr('liveNowSpeed', { tps: formatTps(rate) })}`;
			const usage = formatUsage(tr, digest, average);
			if (leftText === '' && nowText === '' && usage.text === '') {
				detachStrip();
				return false;
			}
			const parts = attachStrip(content);
			parts.prev.textContent = leftText;
			parts.prev.hidden = leftText === '';
			parts.sep.textContent = leftText !== '' && (nowText !== '' || usage.text !== '') ? '·' : '';
			parts.now.textContent = nowText;
			parts.now.hidden = nowText === '';
			parts.sep2.textContent = nowText !== '' && usage.text !== '' ? '·' : '';
			parts.usage.textContent = usage.text;
			parts.usage.hidden = usage.text === '';
			parts.root.title = formatStripTitle(tr, {
				prev,
				prevText,
				average,
				averageText,
				rate,
				ratio: digest.charsPerToken,
				usage,
			});
			return true;
		}

		/** rAF handle of the running presenter (null while parked). */
		let stripFrame = null;
		/** Timestamp of the last paint, so the loop throttles to STRIP_PAINT_MS. */
		let stripPaintedAt = 0;

		/** One animation frame: repaint at most every STRIP_PAINT_MS. */
		function onStripFrame(timestamp) {
			stripFrame = requestAnimationFrame(onStripFrame);
			if (timestamp - stripPaintedAt < STRIP_PAINT_MS) return;
			stripPaintedAt = timestamp;
			paintStrip(timestamp);
		}

		/**
		 * Start the presenter. Browser-only by construction: without
		 * `requestAnimationFrame` (Node tests) the painters are called directly.
		 * @returns {Function} disposer that cancels the loop.
		 */
		function startStripPresenter() {
			if (typeof requestAnimationFrame !== 'function' || stripFrame !== null) return () => {};
			stripFrame = requestAnimationFrame(onStripFrame);
			return () => {
				if (stripFrame !== null) cancelAnimationFrame(stripFrame);
				stripFrame = null;
				resetStripSeries();
				detachStrip();
			};
		}

		/** Active dictionary for paints the slot hands no translate face to. */
		function fallbackDictionary() {
			const lang = typeof document !== 'undefined' ? document.documentElement?.lang : undefined;
			const language = typeof lang === 'string' && lang !== '' ? lang : (typeof navigator !== 'undefined' ? navigator.language : '');
			return String(language ?? '').toLowerCase().startsWith('zh') ? zh : en;
		}

		/** Translate one string outside React (the presenter has no slot props). */
		function fallbackTranslate(key, params = {}) {
			const dictionary = fallbackDictionary();
			const template = dictionary[key] ?? en[key] ?? key;
			return String(template).replace(/\{(\w+)\}/g, (match, name) => (
				params[name] === undefined ? match : String(params[name])));
		}

		/** Selector used when a composition gives the publisher no Chat seat. */
		function noChatSnapshot() {
			return '';
		}

		/**
		 * Mark the document once the publisher has a seat. A missing strip then
		 * has an answer in DevTools: absent marker means the slot never mounted,
		 * present marker means the running row or the Snapshot was empty. The name
		 * differs from the strip's own attribute so `[data-turn-perf-live]` stays
		 * one unique element.
		 */
		function markPublisherReady() {
			const dataset = typeof document === 'undefined' ? undefined : document.documentElement?.dataset;
			if (dataset === undefined || dataset === null) return;
			if (dataset.turnPerfReady !== '1') dataset.turnPerfReady = '1';
		}

		/**
		 * Feed the running strip from the Chat snapshot; renders nothing itself
		 * (the presenter mounts into the built-in running row's own DOM).
		 */
		function RunningStripPublisher({ useChat, useProjection, sessionId, t }) {
			const chatHook = typeof useChat === 'function' ? useChat : noChatSnapshot;
			const json = chatHook((snapshot) => stripDigestJson(snapshot));
			const projection = typeof useProjection === 'function' ? useProjection('turnPerf') : undefined;
			const sessionUsage = typeof useProjection === 'function' ? useProjection('tokenUsage') : undefined;
			const tr = typeof t === 'function' ? t : null;
			useEffect(() => {
				stripFeed.digest = typeof json === 'string' && json !== '' ? stripDigestOf(json) : null;
				stripFeed.average = turnStatsOf(projection);
				stripFeed.sessionUsage = usageTotalOf(sessionUsage);
				stripFeed.sessionId = typeof sessionId === 'string' ? sessionId : null;
				stripFeed.t = tr;
				markPublisherReady();
			}, [json, tr, projection, sessionUsage, sessionId]);
			return null;
		}

		const PANEL_MARGIN = 12;
		const PANEL_GAP = 8;
		/** Hidden but laid out while measuring, like the built-in stat dialog. */
		const MEASURE_STYLE = { visibility: 'hidden', left: 0, top: 0 };

		/** Top clearance for fixed overlays (matches the host's frame clearance). */
		function overlayTopMargin(min) {
			const root = document.documentElement;
			const clearance = Number.parseFloat(getComputedStyle(root).getPropertyValue('--dsh-frame-top-clearance'));
			if (Number.isNaN(clearance)) return min;
			return Math.max(min, (root.hasAttribute('data-fullscreen') ? 0 : clearance) + 20);
		}

		/** Fixed coordinates for a panel above its trigger, viewport-clamped. */
		function useAnchoredPosition(open, anchorRef, panelRef) {
			const [position, setPosition] = useState(null);
			useLayoutEffect(() => {
				if (!open) {
					setPosition(null);
					return undefined;
				}
				const place = () => {
					const rect = anchorRef.current?.getBoundingClientRect();
					if (rect === undefined) return;
					const panel = panelRef.current;
					const width = panel?.offsetWidth ?? 0;
					const height = panel?.offsetHeight ?? 0;
					let left = rect.left;
					let top = rect.top - PANEL_GAP - height;
					if (width > 0) left = Math.min(Math.max(left, PANEL_MARGIN), window.innerWidth - width - PANEL_MARGIN);
					if (height > 0) top = Math.min(Math.max(top, overlayTopMargin(PANEL_MARGIN)), window.innerHeight - height - PANEL_MARGIN);
					setPosition({ left, top });
				};
				place();
				window.addEventListener('scroll', place, true);
				window.addEventListener('resize', place);
				const panel = panelRef.current;
				let observer = null;
				if (typeof ResizeObserver !== 'undefined' && panel !== null) {
					observer = new ResizeObserver(place);
					observer.observe(panel);
				}
				return () => {
					observer?.disconnect();
					window.removeEventListener('scroll', place, true);
					window.removeEventListener('resize', place);
				};
			}, [open, anchorRef, panelRef]);
			return position;
		}

		/** Close the dialog on outside pointerdown or Escape. */
		function useDismiss(rootRef, panelRef, open, setOpen) {
			useEffect(() => {
				if (!open) return undefined;
				const closeOutside = (event) => {
					if (event.target instanceof Node
						&& rootRef.current?.contains(event.target) !== true
						&& panelRef.current?.contains(event.target) !== true) setOpen(false);
				};
				const onKeyDown = (event) => {
					if (event.key === 'Escape') setOpen(false);
				};
				document.addEventListener('pointerdown', closeOutside);
				document.addEventListener('keydown', onKeyDown);
				return () => {
					document.removeEventListener('pointerdown', closeOutside);
					document.removeEventListener('keydown', onKeyDown);
				};
			}, [rootRef, panelRef, open, setOpen]);
		}

		/** Small speed glyph, drawn inline so no icon package is needed. */
		function SpeedIcon() {
			return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': true },
				h('path', {
					fill: 'currentColor',
					d: 'M9.3 1 3 9h4l-.6 6L13 6.6H8.8L9.3 1Z',
				}));
		}

		/** One label/value row in the dialog's two-column grid. */
		function Row({ label, value }) {
			return [h('dt', { key: 'k' }, label), h('dd', { key: 'v' }, value)];
		}

		/**
		 * Resolve the owning turn from the finalized message id. `chatHook` is
		 * invoked unconditionally so the hook count stays stable across renders.
		 */
		function turnOfMessage(chatHook, messageId) {
			return chatHook((snapshot) => {
				if (messageId === undefined || messageId === null) return undefined;
				const nodes = snapshot?.legacy?.nodes;
				if (!Array.isArray(nodes)) return undefined;
				const node = nodes.find((candidate) => candidate?.kind === 'assistant' && candidate.messageId === messageId);
				return node?.turn;
			});
		}

		/**
		 * Insert a portal container into the built-in usage+clock flex child,
		 * immediately before the clock. Exported on the module for testing.
		 * @param {Element} placeholder - the hidden slot placeholder.
		 * @returns {Element | null} the container, or null when the host row is absent.
		 */
		function mountTargetFrom(placeholder) {
			if (placeholder === null || typeof document === 'undefined') return null;
			const tail = placeholder.closest('[data-turn-tail]');
			const actions = tail?.querySelector('[data-clock="end"]');
			const endInfo = actions?.lastElementChild;
			if (endInfo === null || endInfo === undefined) return null;
			const clock = endInfo.lastElementChild ?? null;
			const container = document.createElement('span');
			container.className = 'dtp_slot';
			container.style.display = 'inline-flex';
			if (clock === null) endInfo.appendChild(container);
			else endInfo.insertBefore(container, clock);
			return container;
		}

		/**
		 * Re-anchor by the host's turn attribute: the slot placeholder is not
		 * mounted while the projection value is briefly absent, and a reconnect
		 * can replace the whole action row with fresh DOM nodes.
		 * @param {number} turnId - owning turn number.
		 * @returns {Element | null} a fresh container inside the usage/clock child.
		 */
		function mountTargetFor(turnId) {
			if (typeof document === 'undefined' || turnId === undefined) return null;
			const tail = document.querySelector(`[data-turn-tail="${turnId}"]`);
			const actions = tail?.querySelector('[data-clock="end"]');
			const endInfo = actions?.lastElementChild;
			if (endInfo === null || endInfo === undefined) return null;
			const clock = endInfo.lastElementChild ?? null;
			const container = document.createElement('span');
			container.className = 'dtp_slot';
			container.style.display = 'inline-flex';
			if (clock === null) endInfo.appendChild(container);
			else endInfo.insertBefore(container, clock);
			return container;
		}

		/** One turn's performance: compact trigger + click-to-open detail dialog. */
		function TurnPerfPill({ turn, messageId, useChat, useProjection, t }) {
			// Hooks must run unconditionally: a reconnect briefly drops the
			// projection value, and skipping hooks on that render used to crash
			// the component while built-in actions stayed mounted.
			const [open, setOpen] = useState(false);
			const rootRef = useRef(null);
			const panelRef = useRef(null);
			const placeholderRef = useRef(null);
			const portalRef = useRef(null);
			const [portalTarget, setPortalTarget] = useState(null);
			const pos = useAnchoredPosition(open, rootRef, panelRef);
			useDismiss(rootRef, panelRef, open, setOpen);

			const chatHook = typeof useChat === 'function' ? useChat : () => undefined;
			const turnId = turnIdOf(turn) ?? turnOfMessage(chatHook, messageId);
			const tr = typeof t === 'function' ? t : (key) => key;

			const projection = typeof useProjection === 'function' ? useProjection('turnPerf') : undefined;
			const rows = projection?.turns;
			const row = Array.isArray(rows) && turnId !== undefined
				? rows.find((entry) => entry?.turn === turnId)
				: undefined;
			// The average rows use the same windows as the fastest/slowest rows:
			// a retry-polluted TTFT or decode window would otherwise put the
			// average outside its own range. Old Hosts without the sample sums
			// fall back to the raw turn totals.
			const hasCleanTtft = row !== undefined
				&& typeof row.ttftSampleMs === 'number' && row.ttftSamples > 0;
			const avgTtft = hasCleanTtft
				? row.ttftSampleMs / row.ttftSamples
				: row !== undefined && row.ttftSteps > 0 ? row.ttftMs / row.ttftSteps : null;
			const ttftSampleCount = hasCleanTtft ? row.ttftSamples : (row !== undefined ? row.ttftSteps : 0);
			const ttftExcluded = row !== undefined ? Math.max(0, row.ttftSteps - ttftSampleCount) : 0;
			const hasCleanSpeed = row !== undefined
				&& typeof row.speedSampleMs === 'number'
				&& typeof row.speedSampleTokens === 'number'
				&& row.speedSamples > 0
				&& row.speedSampleMs > 0;
			const tps = hasCleanSpeed
				? row.speedSampleTokens / (row.speedSampleMs / 1000)
				: row !== undefined && typeof row.tps === 'number' && row.tps > 0 ? row.tps : null;
			const hasData = row !== undefined && (avgTtft !== null || tps !== null);

			// Fastest/slowest arrive only once a turn has two usable step
			// samples; a Host that predates them simply omits the fields, and
			// a single sample would just repeat the aggregate row.
			const fastestTtft = row?.fastestTtft ?? null;
			const slowestTtft = row?.slowestTtft ?? null;
			const showTtftRange = fastestTtft !== null && slowestTtft !== null
				&& typeof row?.ttftSamples === 'number' && row.ttftSamples > 1;
			const ttftRangeText = (sample) => tr('ttftRangeValue', {
				value: formatDuration(sample.ms),
				// Step numbers in the session log are 1-based already.
				step: sample.step,
			});

			const fastest = row?.fastest ?? null;
			const slowest = row?.slowest ?? null;
			const showRange = fastest !== null && slowest !== null
				&& typeof row?.speedSamples === 'number' && row.speedSamples > 1;
			const rangeText = (sample) => tr('rangeValue', {
				tps: formatTps(sample.tps),
				step: sample.step,
				count: formatExact(sample.tokens),
			});

			// Re-anchor whenever data returns after a gap or the action row was
			// replaced by a reconnect. The old container is inert once detached.
			useLayoutEffect(() => {
				if (!hasData || turnId === undefined || typeof document === 'undefined') return undefined;
				const current = portalRef.current;
				if (current !== null && current.isConnected) return undefined;
				const container = mountTargetFor(turnId) ?? mountTargetFrom(placeholderRef.current);
				if (container !== null) {
					portalRef.current = container;
					setPortalTarget(container);
				}
				return undefined;
			}, [hasData, turnId]);

			if (!hasData) return null;

			const triggerText = tps !== null
				? tr('trigger', { tps: formatTps(tps) })
				: tr('triggerTtft', { value: formatDuration(avgTtft) });
			const exactSpeed = tr('speed', { tps: tps === null ? '0' : formatTps(tps) });

			const panel = open && h('div', {
				ref: panelRef,
				className: 'dtp_panel',
				role: 'dialog',
				'aria-label': tr('label'),
				style: pos ?? MEASURE_STYLE,
			},
			h('div', { className: 'dtp_title' },
				h('span', { className: 'dtp_titleLabel' }, h(SpeedIcon), tr('label')),
				h('span', { className: 'dtp_titleValue' }, exactSpeed)),
			h('div', { className: 'dtp_titleRule', 'aria-hidden': true }),
			h('dl', { className: 'dtp_details', 'data-turn-perf-details': turnId },
				h(Row, { label: tr('ttft'), value: formatDuration(avgTtft ?? 0) }),
				showTtftRange && h(Row, { label: tr('fastestTtft'), value: ttftRangeText(fastestTtft) }),
				showTtftRange && h(Row, { label: tr('slowestTtft'), value: ttftRangeText(slowestTtft) }),
				h(Row, {
					label: tr('samplesLabel'),
					value: ttftExcluded > 0
						? tr('samplesWithRetry', { count: ttftSampleCount, retried: ttftExcluded })
						: tr('steps', { count: ttftSampleCount }),
				}),
				h(Row, { label: tr('speedLabel'), value: exactSpeed }),
				showRange && h(Row, { label: tr('fastest'), value: rangeText(fastest) }),
				showRange && h(Row, { label: tr('slowest'), value: rangeText(slowest) }),
				h(Row, { label: tr('tokensLabel'), value: tr('tokens', { count: formatExact(row.decodeTokens) }) }),
				h(Row, { label: tr('stepsLabel'), value: tr('steps', { count: row.steps }) }),
				h(Row, { label: tr('modelTime'), value: formatDuration(row.llmMs) }),
				h(Row, { label: tr('toolTime'), value: formatDuration(row.toolMs) })));

			const pill = h('span', { className: 'dtp_root', ref: rootRef, 'data-turn-perf': turnId },
				h('button', {
					type: 'button',
					className: 'dtp_trigger',
					'aria-haspopup': 'dialog',
					'aria-expanded': open,
					title: tr('label'),
					onClick: () => setOpen(!open),
				}, h(SpeedIcon), h('span', { className: 'dtp_label' }, triggerText)),
				open && typeof document !== 'undefined' && document.body
					? ReactDOM.createPortal(panel, document.body)
					: null);

			return h(React.Fragment, null,
				h('span', {
					ref: placeholderRef,
					style: { display: 'none' },
					'data-dtp-anchor': turnId,
				}),
				portalTarget !== null && typeof document !== 'undefined'
					? ReactDOM.createPortal(pill, portalTarget)
					: pill);
		}

		const inject = ['slots', 'locale'];

		/** Scoped styles copied from the built-in stat dialog, theme tokens only. */
		const CSS = [
			'.dtp_root{min-width:0;display:inline-flex}',
			'.dtp_trigger{min-width:0;height:calc(28px + var(--dsh-content-font-delta,0px));border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);font-variant-numeric:tabular-nums;line-height:calc(24px + var(--dsh-content-font-delta,0px));white-space:nowrap;cursor:pointer;background:0 0;border:none;align-items:center;gap:4px;padding:6px 8px;display:inline-flex}',
			'.dtp_trigger svg{width:calc(15px + var(--dsh-content-font-delta,0px));height:calc(15px + var(--dsh-content-font-delta,0px));flex:none}',
			'.dtp_trigger:hover,.dtp_trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary)}',
			'.dtp_label{text-overflow:ellipsis;min-width:0;overflow:hidden}',
			'@media (width<=480px){.dtp_trigger{width:calc(28px + var(--dsh-content-font-delta,0px));justify-content:center;padding:6px}.dtp_trigger .dtp_label{display:none}}',
			'.dtp_panel{z-index:1100;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);width:max-content;min-width:min(300px,100vw - 24px);max-width:min(440px,100vw - 24px);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-secondary);cursor:default;border:0;padding:16px;font-size:12px;line-height:18px;position:fixed}',
			'.dtp_title{color:var(--dsw-alias-label-primary);justify-content:space-between;gap:16px;margin-bottom:8px;font-weight:500;display:flex}',
			'.dtp_titleRule{border-top:.5px solid var(--dsw-alias-border-l2);margin-bottom:10px}',
			'.dtp_titleValue{font-variant-numeric:tabular-nums}',
			'.dtp_titleLabel{align-items:center;gap:6px;min-width:0;display:inline-flex}',
			'.dtp_titleLabel svg{flex:none;width:14px;height:14px}',
			'.dtp_details{color:var(--dsw-alias-label-tertiary);grid-template-columns:minmax(76px,auto) minmax(0,1fr);gap:6px 16px;margin:0;display:grid}',
			'.dtp_details dt,.dtp_details dd{min-width:0;margin:0}',
			'.dtp_details dd{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;text-align:right}',
			'.dtp_live{display:inline-flex;align-items:center;gap:4px;min-width:0;white-space:nowrap;overflow:hidden;opacity:.75;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);font-variant-numeric:tabular-nums;line-height:inherit}',
			'.dtp_liveSeg{min-width:0;overflow:hidden;text-overflow:ellipsis}',
			'.dtp_liveSeg[hidden]{display:none}',
			'.dtp_liveSep{opacity:.55}',
			'.dtp_liveUsage{font-variant-numeric:tabular-nums;white-space:nowrap}',
			'@media (width<=520px){.dtp_live{display:none}}',
		].join('\n');

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-perf: dictionaries');
			ctx.effect(() => {
				if (typeof document === 'undefined') return () => {};
				const id = 'dsh-turn-perf/dialog.css';
				if (document.querySelector(`style[data-plugin-css="${id}"]`) !== null) return () => {};
				const tag = document.createElement('style');
				tag.dataset.plugin = 'dsh-turn-perf';
				tag.dataset.pluginCss = id;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return () => tag.remove();
			}, 'dsh-turn-perf: dialog styles');
			ctx.effect(startStripPresenter, 'dsh-turn-perf: running strip');
			ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
				name: 'conversation.chat.assistant-actions',
				id: 'dsh-turn-perf',
				order: 40,
				locale: NS,
			}, TurnPerfPill));
			// The running row has no slot of its own, so the publisher only needs a
			// seat that outlives every Turn: the composer dock renders on each
			// Session and this entry renders nothing.
			ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
				name: 'conversation.composer.dock',
				id: 'dsh-turn-perf-live',
				order: 900,
				locale: NS,
			}, RunningStripPublisher));
		}

		return {
			inject,
			apply,
			_mountTargetFrom: mountTargetFrom,
			_mountTargetFor: mountTargetFor,
			_stripDigest: stripDigest,
			_stripFeed: stripFeed,
			_paintStrip: paintStrip,
			_turnStatsOf: turnStatsOf,
			_formatCompactTokens: formatCompactTokens,
			_usageTotalOf: usageTotalOf,
			_billedOf: billedOf,
			_turnUsageOf: turnUsageOf,
			_usageBaseline: () => usageBaseline,
			_resetUsageBaseline: () => { usageBaseline = { turn: null, usage: null }; },
		};
	},
});
