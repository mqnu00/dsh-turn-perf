/**
 * Pure per-turn performance fold for the `turnPerf` session projection.
 *
 * Mirrors the semantics of `@deepseek-ai/dsh-session-stats` (step/start →
 * assistant/message for model time, first non-empty delta for TTFT, first
 * token → assembled message for decode time) but groups the totals by Turn
 * instead of accumulating one whole-session row, and keeps each turn's
 * fastest and slowest TTFT and per-step decode speed beside its aggregates.
 * The fold is synchronous and plain JSON so the projection registry can
 * checkpoint it.
 *
 * No runtime imports: the registry only calls `stateSchema.parse()` and
 * `wire.viewSchema.parse()`, so the two small validators below implement that
 * one method themselves. This keeps the plugin dependency-free.
 *
 * @module dsh-turn-perf/fold
 */

/** Projection key claimed by this plugin. */
export const TURN_PERF_KEY = 'turnPerf';

/** Bound on retained turns in a persisted projection cell (newest win). */
export const MAX_TURNS = 200;

/** Current fold/checkpoint format. Bump when fields or event semantics change. */
export const STATE_VERSION = 4;

/**
 * Shortest decode window (ms) a step needs to become a fastest/slowest speed
 * sample. Shorter windows are streaming bursts, not sustained generation:
 * their span is a few network chunk arrivals, so provider batching and millisecond
 * rounding dominate the quotient (a 79-token step that commits 178 ms after
 * its first token would read as 444 tok/s). Half a second of decode keeps the
 * rate a generation measurement.
 */
export const MIN_SPEED_SAMPLE_MS = 500;

/** Create one empty per-turn bucket. */
export function emptyBucket(turn) {
	return {
		turn,
		steps: 0,
		llmMs: 0,
		toolMs: 0,
		ttftMs: 0,
		ttftSteps: 0,
		ttftSamples: 0,
		ttftSampleMs: 0,
		fastestTtft: null,
		slowestTtft: null,
		decodeMs: 0,
		decodeTokens: 0,
		decodeSteps: 0,
		speedSamples: 0,
		speedSampleMs: 0,
		speedSampleTokens: 0,
		fastest: null,
		slowest: null,
	};
}

/** Initial state: no turns, no open step, no in-flight tool calls. */
export function initState() {
	return { turns: {}, openStep: null, pendingCalls: {}, lastTurn: null };
}

/** Whether a value is a finite, non-negative number. */
function nonNegativeNumber(value) {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Whether a value is a finite, non-negative integer. */
function nonNegativeInteger(value) {
	return nonNegativeNumber(value) && Number.isInteger(value);
}

/** Plain-object guard (persisted JSON never carries prototypes). */
function isObject(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate one retained fastest/slowest sample. A sample keeps the step it
 * came from and the raw decode reading, so the view can derive its tok/s
 * without trusting a stored rate.
 */
function validSpeedSample(sample) {
	return sample === null || (isObject(sample)
		&& nonNegativeInteger(sample.step)
		&& nonNegativeNumber(sample.tokens)
		&& nonNegativeNumber(sample.decodeMs)
		&& sample.decodeMs > 0);
}

/** Validate one retained fastest/slowest TTFT sample. */
function validTtftSample(sample) {
	return sample === null || (isObject(sample)
		&& nonNegativeInteger(sample.step)
		&& nonNegativeNumber(sample.ms));
}

/** Validate one bucket read back from a checkpoint. */
function validBucket(bucket, turnKey) {
	return isObject(bucket)
		&& nonNegativeInteger(bucket.turn)
		&& String(bucket.turn) === String(turnKey)
		&& nonNegativeInteger(bucket.steps)
		&& nonNegativeNumber(bucket.llmMs)
		&& nonNegativeNumber(bucket.toolMs)
		&& nonNegativeNumber(bucket.ttftMs)
		&& nonNegativeInteger(bucket.ttftSteps)
		&& nonNegativeInteger(bucket.ttftSamples)
		&& nonNegativeNumber(bucket.ttftSampleMs)
		&& validTtftSample(bucket.fastestTtft)
		&& validTtftSample(bucket.slowestTtft)
		&& nonNegativeNumber(bucket.decodeMs)
		&& nonNegativeNumber(bucket.decodeTokens)
		&& nonNegativeInteger(bucket.decodeSteps)
		&& nonNegativeInteger(bucket.speedSamples)
		&& nonNegativeNumber(bucket.speedSampleMs)
		&& nonNegativeNumber(bucket.speedSampleTokens)
		&& validSpeedSample(bucket.fastest)
		&& validSpeedSample(bucket.slowest);
}

/** Minimal zod-shaped schema: the registry only ever calls `.parse`. */
function schema(name, validate) {
	return {
		parse(value) {
			if (!validate(value)) throw new TypeError(`dsh-turn-perf: invalid ${name}`);
			return value;
		},
	};
}

const stateSchema = schema('turnPerf state', (value) => {
	if (!isObject(value) || !isObject(value.turns) || !isObject(value.pendingCalls)) return false;
	if (value.openStep !== null && (!isObject(value.openStep)
		|| !nonNegativeInteger(value.openStep.turn)
		|| !nonNegativeInteger(value.openStep.step)
		|| !nonNegativeNumber(value.openStep.startTime)
		|| typeof value.openStep.retriedAfterToken !== 'boolean'
		|| typeof value.openStep.retriedBeforeToken !== 'boolean'
		|| !(value.openStep.firstTokenTime === null || nonNegativeNumber(value.openStep.firstTokenTime)))) return false;
	if (!(value.lastTurn === null || nonNegativeInteger(value.lastTurn))) return false;
	for (const [key, bucket] of Object.entries(value.turns)) {
		if (!validBucket(bucket, key)) return false;
	}
	for (const entry of Object.values(value.pendingCalls)) {
		if (!isObject(entry) || !nonNegativeInteger(entry.turn) || !nonNegativeNumber(entry.time)) return false;
	}
	return true;
});

/** Validate one fastest/slowest sample as it crosses the wire. */
function validViewSample(sample) {
	return sample === null || (isObject(sample)
		&& nonNegativeInteger(sample.step)
		&& nonNegativeNumber(sample.tokens)
		&& nonNegativeNumber(sample.decodeMs)
		&& nonNegativeNumber(sample.tps));
}

/** Validate one fastest/slowest TTFT sample as it crosses the wire. */
function validViewTtftSample(sample) {
	return sample === null || (isObject(sample)
		&& nonNegativeInteger(sample.step)
		&& nonNegativeNumber(sample.ms));
}

const viewSchema = schema('turnPerf view', (value) => isObject(value) && Array.isArray(value.turns)
	&& value.turns.every((row) => isObject(row)
		&& nonNegativeInteger(row.turn)
		&& nonNegativeInteger(row.steps)
		&& nonNegativeNumber(row.llmMs)
		&& nonNegativeNumber(row.toolMs)
		&& nonNegativeNumber(row.ttftMs)
		&& nonNegativeInteger(row.ttftSteps)
		&& nonNegativeInteger(row.ttftSamples)
		&& nonNegativeNumber(row.ttftSampleMs)
		&& validViewTtftSample(row.fastestTtft)
		&& validViewTtftSample(row.slowestTtft)
		&& nonNegativeNumber(row.decodeMs)
		&& nonNegativeNumber(row.decodeTokens)
		&& nonNegativeInteger(row.decodeSteps)
		&& nonNegativeInteger(row.speedSamples)
		&& nonNegativeNumber(row.speedSampleMs)
		&& nonNegativeNumber(row.speedSampleTokens)
		&& validViewSample(row.fastest)
		&& validViewSample(row.slowest)
		&& (row.tps === null || nonNegativeNumber(row.tps))));

/** Provider-reported completion tokens, guarded like the core window fold. */
function usageOutputTokens(usage) {
	if (!isObject(usage)) return null;
	const value = usage.outputTokens;
	return nonNegativeNumber(value) ? value : null;
}

/** First member of one packed delta run that counts as an output token. */
function runFirstTokenTime(run) {
	if (run.type === 'tool-call-chunks' && run.name !== undefined) return run.time0;
	const fragments = run.type === 'tool-call-chunks' ? run.args : run.texts;
	if (!Array.isArray(fragments)) return undefined;
	let time = run.time0;
	for (let index = 0; index < fragments.length; index += 1) {
		if (index > 0) time += run.dt[index - 1];
		if (fragments[index] !== '') return time;
	}
	return undefined;
}

/** Whether one stream chunk is the model's first output token. */
function isTokenDelta(chunk) {
	if (!isObject(chunk)) return false;
	switch (chunk.type) {
		case 'text-delta':
		case 'reasoning-delta':
			return chunk.text !== '';
		case 'tool-call-delta':
			return chunk.argumentsDelta !== '' || chunk.name !== undefined;
		default:
			return false;
	}
}

/**
 * Time of the first output token in one compact durable stream.
 * Matches `assistantStreamFirstTokenTime` from `@deepseek-ai/dsh-llm`.
 * @param {unknown} stream - compact records from one assistant attempt/message.
 * @returns {number | undefined} the first token time, when recorded.
 */
export function firstTokenTime(stream) {
	if (!Array.isArray(stream)) return undefined;
	for (const record of stream) {
		if (!isObject(record)) continue;
		const time = record.type === 'chunk'
			? (isTokenDelta(record.chunk) ? record.time : undefined)
			: runFirstTokenTime(record);
		if (nonNegativeNumber(time)) return time;
	}
	return undefined;
}

/** Decode throughput of one sample: tokens per second of its decode window. */
function speedOf(sample) {
	return sample.tokens / (sample.decodeMs / 1000);
}

/**
 * Add one step's TTFT reading to its turn and, when the first token was not
 * preceded by a retry, move the turn's fastest/slowest TTFT sample.
 * @param {object} bucket - the turn's current bucket.
 * @param {number} step - the step index the reading came from.
 * @param {number} ms - step/start → first token.
 * @param {boolean} comparable - false when retries preceded the first token.
 * @returns {object} the next bucket.
 */
function addTtftSample(bucket, step, ms, comparable) {
	const next = {
		...bucket,
		ttftMs: bucket.ttftMs + ms,
		ttftSteps: bucket.ttftSteps + 1,
	};
	if (!comparable) return next;
	const sample = { step, ms };
	return {
		...next,
		ttftSamples: bucket.ttftSamples + 1,
		ttftSampleMs: bucket.ttftSampleMs + ms,
		fastestTtft: bucket.fastestTtft === null || ms < bucket.fastestTtft.ms ? sample : bucket.fastestTtft,
		slowestTtft: bucket.slowestTtft === null || ms > bucket.slowestTtft.ms ? sample : bucket.slowestTtft,
	};
}

/**
 * Add one step's decode reading to its turn and, when the reading is a
 * sustained generation window, move the turn's fastest/slowest sample.
 * @param {object} bucket - the turn's current bucket.
 * @param {number} step - the step index the reading came from.
 * @param {number} tokens - provider-reported output tokens.
 * @param {number} decodeMs - first token → assembled message.
 * @param {boolean} comparable - false when a mid-step retry stretched the window.
 * @returns {object} the next bucket.
 */
function addDecodeSample(bucket, step, tokens, decodeMs, comparable) {
	const next = {
		...bucket,
		decodeMs: bucket.decodeMs + decodeMs,
		decodeTokens: bucket.decodeTokens + tokens,
		decodeSteps: bucket.decodeSteps + 1,
	};
	if (!comparable || tokens <= 0 || decodeMs < MIN_SPEED_SAMPLE_MS) return next;
	const sample = { step, tokens, decodeMs };
	const tps = speedOf(sample);
	return {
		...next,
		speedSamples: bucket.speedSamples + 1,
		speedSampleMs: bucket.speedSampleMs + decodeMs,
		speedSampleTokens: bucket.speedSampleTokens + tokens,
		fastest: bucket.fastest === null || tps > speedOf(bucket.fastest) ? sample : bucket.fastest,
		slowest: bucket.slowest === null || tps < speedOf(bucket.slowest) ? sample : bucket.slowest,
	};
}

/** Return the bucket for `turn`, or null when the turn has no state yet. */
function bucketOf(state, turn) {
	const key = String(turn);
	return Object.hasOwn(state.turns, key) ? state.turns[key] : null;
}

/** Apply a pure updater to one turn's bucket, preserving references when unchanged. */
function withBucket(state, turn, update) {
	const key = String(turn);
	const previous = bucketOf(state, turn) ?? emptyBucket(turn);
	const next = update(previous);
	if (next === previous) return state;
	return { ...state, turns: { ...state.turns, [key]: next } };
}

/** Keep only the newest `MAX_TURNS` buckets (a persisted cell must stay bounded). */
function prune(state) {
	const keys = Object.keys(state.turns);
	if (keys.length <= MAX_TURNS) return state;
	const keep = new Set(keys
		.map((key) => [key, Number(key)])
		.sort((a, b) => b[1] - a[1])
		.slice(0, MAX_TURNS)
		.map(([key]) => key));
	const turns = {};
	for (const [key, bucket] of Object.entries(state.turns)) {
		if (keep.has(key)) turns[key] = bucket;
	}
	return { ...state, turns };
}

/** Whether an open-step boundary belongs to the event's turn and step. */
function matchesOpen(open, data) {
	return open !== null && open.turn === data.turn && open.step === data.step;
}

/**
 * Fold one committed session event into the per-turn state.
 * Uninteresting events return the same reference so the change feed stays quiet.
 * @param {object} state - previous fold state.
 * @param {object} event - committed SessionEvent.
 * @returns {object} next fold state.
 */
export function apply(state, event) {
	const data = isObject(event.data) ? event.data : {};
	switch (event.type) {
		case 'step/start': {
			const next = withBucket(state, data.turn, (bucket) => bucket);
			return {
				...next,
				openStep: {
					turn: data.turn,
					step: data.step,
					startTime: event.time,
					firstTokenTime: null,
					retriedAfterToken: false,
					retriedBeforeToken: false,
				},
			};
		}
		case 'assistant/attempt': {
			const open = state.openStep;
			if (!matchesOpen(open, data) || open.firstTokenTime !== null) return state;
			const first = firstTokenTime(data.stream);
			if (first === undefined) return state;
			return { ...state, openStep: { ...open, firstTokenTime: first } };
		}
		case 'llm/retry':
		case 'llm/retry-started': {
			// A retry after the first token stretches the decode window across
			// the failed attempt and the backoff, so that step's rate is not a
			// generation measurement. A retry before any token folds the failed
			// attempt and its backoff into the TTFT. Both are flagged: the step
			// still contributes to the totals, just not to the comparison.
			const open = state.openStep;
			if (!matchesOpen(open, data)) return state;
			if (open.firstTokenTime === null) {
				if (open.retriedBeforeToken) return state;
				return { ...state, openStep: { ...open, retriedBeforeToken: true } };
			}
			if (open.retriedAfterToken) return state;
			return { ...state, openStep: { ...open, retriedAfterToken: true } };
		}
		case 'assistant/message': {
			const open = state.openStep;
			if (!matchesOpen(open, data)) return state;
			const first = open.firstTokenTime ?? firstTokenTime(data.stream) ?? null;
			const modelMs = Math.max(0, event.time - open.startTime);
			let next = withBucket(state, data.turn, (bucket) => ({ ...bucket, llmMs: bucket.llmMs + modelMs }));
			if (first !== null) {
				const ttft = Math.max(0, first - open.startTime);
				next = withBucket(next, data.turn, (bucket) => addTtftSample(
					bucket,
					data.step,
					ttft,
					!open.retriedBeforeToken,
				));
				const outputTokens = usageOutputTokens(data.usage);
				if (outputTokens !== null) {
					const decodeMs = Math.max(0, event.time - first);
					next = withBucket(next, data.turn, (bucket) => addDecodeSample(
						bucket,
						data.step,
						outputTokens,
						decodeMs,
						!open.retriedAfterToken,
					));
				}
			}
			return { ...next, openStep: null };
		}
		case 'tool/call':
			return {
				...state,
				pendingCalls: {
					...state.pendingCalls,
					[data.callId]: { turn: data.turn, time: event.time },
				},
			};
		case 'tool/result': {
			const callId = data.message?.source?.callId;
			if (typeof callId !== 'string' && typeof callId !== 'object') return state;
			const pending = Object.hasOwn(state.pendingCalls, callId) ? state.pendingCalls[callId] : undefined;
			if (pending === undefined) return state;
			const toolMs = Math.max(0, event.time - pending.time);
			const pendingCalls = Object.fromEntries(Object.entries(state.pendingCalls).filter(([id]) => id !== callId));
			const next = withBucket(state, pending.turn, (bucket) => ({ ...bucket, toolMs: bucket.toolMs + toolMs }));
			return { ...next, pendingCalls };
		}
		case 'step/end': {
			const next = withBucket(state, data.turn, (bucket) => ({ ...bucket, steps: bucket.steps + 1 }));
			return prune({
				...next,
				lastTurn: data.turn,
				openStep: null,
			});
		}
		case 'turn/end': {
			const pendingCalls = Object.fromEntries(Object.entries(state.pendingCalls)
				.filter(([, entry]) => entry.turn !== data.turn));
			const next = Object.keys(pendingCalls).length === Object.keys(state.pendingCalls).length
				? state
				: { ...state, pendingCalls };
			return prune(next);
		}
		default:
			return state;
	}
}

/** One retained TTFT sample as a wire value. */
function toTtftSample(sample) {
	return sample === null ? null : { step: sample.step, ms: sample.ms };
}

/** One retained sample as a wire value, with its rate derived on read. */
function toSpeedSample(sample) {
	if (sample === null) return null;
	return {
		step: sample.step,
		tokens: sample.tokens,
		decodeMs: sample.decodeMs,
		tps: speedOf(sample),
	};
}

/** Turn to wire row: TTFT and decode extremes plus the underlying totals. */
function toRow(bucket) {
	return {
		turn: bucket.turn,
		steps: bucket.steps,
		llmMs: bucket.llmMs,
		toolMs: bucket.toolMs,
		ttftMs: bucket.ttftMs,
		ttftSteps: bucket.ttftSteps,
		ttftSamples: bucket.ttftSamples,
		ttftSampleMs: bucket.ttftSampleMs,
		fastestTtft: toTtftSample(bucket.fastestTtft),
		slowestTtft: toTtftSample(bucket.slowestTtft),
		decodeMs: bucket.decodeMs,
		decodeTokens: bucket.decodeTokens,
		decodeSteps: bucket.decodeSteps,
		speedSamples: bucket.speedSamples,
		speedSampleMs: bucket.speedSampleMs,
		speedSampleTokens: bucket.speedSampleTokens,
		fastest: toSpeedSample(bucket.fastest),
		slowest: toSpeedSample(bucket.slowest),
		tps: bucket.decodeMs > 0 ? bucket.decodeTokens / (bucket.decodeMs / 1000) : null,
	};
}

/** Sort ascending by turn so old→new matches the chat transcript. */
function viewRows(state) {
	return Object.values(state.turns)
		.map(toRow)
		.sort((a, b) => a.turn - b.turn);
}

/** The projection unit registered on `ctx.sessionProjections`. */
export const turnPerfProjectionDefinition = {
	key: TURN_PERF_KEY,
	stateVersion: STATE_VERSION,
	stateSchema,
	init: initState,
	apply,
	wire: {
		viewSchema,
		view: (state) => ({ turns: viewRows(state) }),
	},
};
