/**
 * Pure per-turn performance fold for the `turnPerf` session projection.
 *
 * Mirrors the semantics of `@deepseek-ai/dsh-session-stats` (step/start →
 * assistant/message for model time, first non-empty delta for TTFT, first
 * token → assembled message for decode time) but groups the totals by Turn
 * instead of accumulating one whole-session row. The fold is synchronous and
 * plain JSON so the projection registry can checkpoint it.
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
export const STATE_VERSION = 1;

/** Create one empty per-turn bucket. */
export function emptyBucket(turn) {
	return {
		turn,
		steps: 0,
		llmMs: 0,
		toolMs: 0,
		ttftMs: 0,
		ttftSteps: 0,
		decodeMs: 0,
		decodeTokens: 0,
		decodeSteps: 0,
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
		&& nonNegativeNumber(bucket.decodeMs)
		&& nonNegativeNumber(bucket.decodeTokens)
		&& nonNegativeInteger(bucket.decodeSteps);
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

const viewSchema = schema('turnPerf view', (value) => isObject(value) && Array.isArray(value.turns)
	&& value.turns.every((row) => isObject(row)
		&& nonNegativeInteger(row.turn)
		&& nonNegativeInteger(row.steps)
		&& nonNegativeNumber(row.llmMs)
		&& nonNegativeNumber(row.toolMs)
		&& nonNegativeNumber(row.ttftMs)
		&& nonNegativeInteger(row.ttftSteps)
		&& nonNegativeNumber(row.decodeMs)
		&& nonNegativeNumber(row.decodeTokens)
		&& nonNegativeInteger(row.decodeSteps)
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
		case 'assistant/message': {
			const open = state.openStep;
			if (!matchesOpen(open, data)) return state;
			const first = open.firstTokenTime ?? firstTokenTime(data.stream) ?? null;
			const modelMs = Math.max(0, event.time - open.startTime);
			let next = withBucket(state, data.turn, (bucket) => ({ ...bucket, llmMs: bucket.llmMs + modelMs }));
			if (first !== null) {
				const ttft = Math.max(0, first - open.startTime);
				next = withBucket(next, data.turn, (bucket) => ({
					...bucket,
					ttftMs: bucket.ttftMs + ttft,
					ttftSteps: bucket.ttftSteps + 1,
				}));
				const outputTokens = usageOutputTokens(data.usage);
				if (outputTokens !== null) {
					const decodeMs = Math.max(0, event.time - first);
					next = withBucket(next, data.turn, (bucket) => ({
						...bucket,
						decodeMs: bucket.decodeMs + decodeMs,
						decodeTokens: bucket.decodeTokens + outputTokens,
						decodeSteps: bucket.decodeSteps + 1,
					}));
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

/** Turn to wire row: decode throughput plus the underlying totals. */
function toRow(bucket) {
	return {
		turn: bucket.turn,
		steps: bucket.steps,
		llmMs: bucket.llmMs,
		toolMs: bucket.toolMs,
		ttftMs: bucket.ttftMs,
		ttftSteps: bucket.ttftSteps,
		decodeMs: bucket.decodeMs,
		decodeTokens: bucket.decodeTokens,
		decodeSteps: bucket.decodeSteps,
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
