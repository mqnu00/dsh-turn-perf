import test from 'node:test';
import assert from 'node:assert/strict';
import {
	MAX_TURNS,
	MIN_SPEED_SAMPLE_MS,
	apply,
	emptyBucket,
	firstTokenTime,
	initState,
	turnPerfProjectionDefinition,
} from '../lib/fold.js';

const stream = (time) => ({ type: 'chunk', time, chunk: { type: 'text-delta', text: 'x' } });
const event = (type, time, data) => ({ type, time, data });

function fold(events) {
	return events.reduce(apply, initState());
}

test('firstTokenTime reads raw chunks and packed runs', () => {
	assert.equal(firstTokenTime([stream(1234)]), 1234);
	assert.equal(firstTokenTime([
		{ type: 'chunk', time: 10, chunk: { type: 'block-start', blockType: 'text' } },
		stream(20),
	]), 20);
	assert.equal(firstTokenTime([
		{ type: 'text-chunks', time0: 100, index: 0, dt: [5, 7], texts: ['', '', 'a'] },
	]), 112);
	assert.equal(firstTokenTime([
		{ type: 'tool-call-chunks', time0: 300, index: 0, dt: [], id: 'c1', name: 'bash', args: [''] },
	]), 300);
	assert.equal(firstTokenTime([]), undefined);
	assert.equal(firstTokenTime(undefined), undefined);
});

test('one turn with one step produces TTFT, decode and TPS', () => {
	const state = fold([
		event('turn/start', 900, { turn: 1 }),
		event('step/start', 1000, { turn: 1, step: 0 }),
		event('assistant/attempt', 1050, { turn: 1, step: 0, stream: [stream(1200)] }),
		event('assistant/message', 2000, {
			turn: 1,
			step: 0,
			stream: [stream(1200)],
			usage: { outputTokens: 100 },
		}),
		event('step/end', 2010, { turn: 1, step: 0 }),
		event('turn/end', 2020, { turn: 1, reason: { kind: 'success' } }),
	]);
	const bucket = state.turns['1'];
	assert.deepEqual(bucket, {
		...emptyBucket(1),
		steps: 1,
		llmMs: 1000,
		ttftMs: 200,
		ttftSteps: 1,
		ttftSamples: 1,
		ttftSampleMs: 200,
		fastestTtft: { step: 0, ms: 200 },
		slowestTtft: { step: 0, ms: 200 },
		decodeMs: 800,
		decodeTokens: 100,
		decodeSteps: 1,
		speedSamples: 1,
		speedSampleMs: 800,
		speedSampleTokens: 100,
		fastest: { step: 0, tokens: 100, decodeMs: 800 },
		slowest: { step: 0, tokens: 100, decodeMs: 800 },
	});
	const view = turnPerfProjectionDefinition.wire.view(state);
	assert.equal(view.turns[0].tps, 125);
	assert.equal(view.turns[0].fastest.tps, 125);
	assert.equal(view.turns[0].slowest.tps, 125);
	assert.equal(view.turns[0].fastestTtft.ms, 200);
	assert.equal(view.turns[0].slowestTtft.ms, 200);
	turnPerfProjectionDefinition.wire.viewSchema.parse(view);
	turnPerfProjectionDefinition.stateSchema.parse(state);
});

test('multiple steps in one turn accumulate and retries do not double-count TTFT', () => {
	const state = fold([
		event('step/start', 0, { turn: 3, step: 0 }),
		event('assistant/attempt', 10, { turn: 3, step: 0, stream: [stream(40)] }),
		event('assistant/attempt', 20, { turn: 3, step: 0, stream: [stream(60)] }),
		event('assistant/message', 100, { turn: 3, step: 0, stream: [stream(40)], usage: { outputTokens: 10 } }),
		event('step/end', 110, { turn: 3, step: 0 }),
		event('step/start', 200, { turn: 3, step: 1 }),
		event('assistant/message', 500, { turn: 3, step: 1, stream: [stream(300)], usage: { outputTokens: 20 } }),
		event('step/end', 510, { turn: 3, step: 1 }),
	]);
	const bucket = state.turns['3'];
	assert.equal(bucket.ttftMs, 140); // step 0: 40ms, step 1: 100ms
	assert.equal(bucket.ttftSteps, 2);
	assert.equal(bucket.ttftSamples, 2);
	assert.equal(bucket.ttftSampleMs, 140);
	assert.deepEqual(bucket.fastestTtft, { step: 0, ms: 40 });
	assert.deepEqual(bucket.slowestTtft, { step: 1, ms: 100 });
	assert.equal(bucket.decodeMs, 260); // step 0: 60ms, step 1: 200ms
	assert.equal(bucket.decodeTokens, 30);
	assert.equal(bucket.llmMs, 400);
	assert.equal(bucket.steps, 2);
	// Both decode windows are under the sustained-sample threshold.
	assert.equal(bucket.speedSamples, 0);
	assert.equal(bucket.speedSampleMs, 0);
	assert.equal(bucket.speedSampleTokens, 0);
	assert.equal(bucket.fastest, null);
	assert.equal(bucket.slowest, null);
});

test('fastest and slowest track the widest and narrowest step speeds', () => {
	const state = fold([
		event('step/start', 0, { turn: 4, step: 0 }),
		event('assistant/attempt', 100, { turn: 4, step: 0, stream: [stream(100)] }),
		event('assistant/message', 1300, { turn: 4, step: 0, usage: { outputTokens: 120 } }),
		event('step/end', 1310, { turn: 4, step: 0 }),
		event('step/start', 2000, { turn: 4, step: 1 }),
		event('assistant/attempt', 2100, { turn: 4, step: 1, stream: [stream(2100)] }),
		event('assistant/message', 2600, { turn: 4, step: 1, usage: { outputTokens: 100 } }),
		event('step/end', 2610, { turn: 4, step: 1 }),
		event('step/start', 3000, { turn: 4, step: 2 }),
		event('assistant/attempt', 3100, { turn: 4, step: 2, stream: [stream(3100)] }),
		event('assistant/message', 3700, { turn: 4, step: 2, usage: { outputTokens: 30 } }),
		event('step/end', 3710, { turn: 4, step: 2 }),
	]);
	const bucket = state.turns['4'];
	assert.equal(bucket.speedSamples, 3);
	assert.equal(bucket.speedSampleMs, 2300);
	assert.equal(bucket.speedSampleTokens, 250);
	assert.deepEqual(bucket.fastest, { step: 1, tokens: 100, decodeMs: 500 });
	assert.deepEqual(bucket.slowest, { step: 2, tokens: 30, decodeMs: 600 });
	assert.equal(bucket.ttftSamples, 3);
	assert.equal(bucket.ttftSampleMs, 300);
	assert.deepEqual(bucket.fastestTtft, { step: 0, ms: 100 });
	assert.deepEqual(bucket.slowestTtft, { step: 0, ms: 100 });
	const row = turnPerfProjectionDefinition.wire.view(state).turns[0];
	assert.equal(row.tps, 250 / 2.3);
	assert.equal(row.fastest.tps, 200);
	assert.equal(row.slowest.tps, 50);
	assert.equal(row.speedSamples, 3);
	turnPerfProjectionDefinition.wire.viewSchema.parse({ turns: [row] });
});

test('fastest and slowest TTFT track step latency', () => {
	const state = fold([
		event('step/start', 0, { turn: 9, step: 1 }),
		event('assistant/attempt', 50, { turn: 9, step: 1, stream: [stream(100)] }),
		event('assistant/message', 2000, { turn: 9, step: 1, usage: { outputTokens: 100 } }),
		event('step/end', 2010, { turn: 9, step: 1 }),
		event('step/start', 3000, { turn: 9, step: 2 }),
		event('assistant/attempt', 4000, { turn: 9, step: 2, stream: [stream(8000)] }),
		event('assistant/message', 10000, { turn: 9, step: 2, usage: { outputTokens: 100 } }),
		event('step/end', 10010, { turn: 9, step: 2 }),
		event('step/start', 11000, { turn: 9, step: 3 }),
		event('assistant/attempt', 11100, { turn: 9, step: 3, stream: [stream(11300)] }),
		event('assistant/message', 13000, { turn: 9, step: 3, usage: { outputTokens: 100 } }),
		event('step/end', 13010, { turn: 9, step: 3 }),
	]);
	const bucket = state.turns['9'];
	assert.equal(bucket.ttftSamples, 3);
	assert.equal(bucket.ttftSampleMs, 5400);
	assert.deepEqual(bucket.fastestTtft, { step: 1, ms: 100 });
	assert.deepEqual(bucket.slowestTtft, { step: 2, ms: 5000 });
	assert.equal(bucket.speedSampleMs, 5600);
	assert.equal(bucket.speedSampleTokens, 300);
	const row = turnPerfProjectionDefinition.wire.view(state).turns[0];
	assert.equal(row.fastestTtft.ms, 100);
	assert.equal(row.slowestTtft.ms, 5000);
	assert.equal(row.ttftSampleMs, 5400);
	turnPerfProjectionDefinition.wire.viewSchema.parse({ turns: [row] });
});

test('sub-threshold decode windows never become speed extremes', () => {
	const state = fold([
		event('step/start', 0, { turn: 6, step: 0 }),
		event('assistant/attempt', 1000, { turn: 6, step: 0, stream: [stream(1000)] }),
		// 79 tokens in 178 ms would read as 444 tok/s: a chunk burst, not a rate.
		event('assistant/message', 1178, { turn: 6, step: 0, usage: { outputTokens: 79 } }),
		event('step/end', 1180, { turn: 6, step: 0 }),
		event('step/start', 2000, { turn: 6, step: 1 }),
		event('assistant/attempt', 2000, { turn: 6, step: 1, stream: [stream(2000)] }),
		event('assistant/message', 2000 + MIN_SPEED_SAMPLE_MS, {
			turn: 6,
			step: 1,
			usage: { outputTokens: 20 },
		}),
		event('step/end', 2600, { turn: 6, step: 1 }),
	]);
	const bucket = state.turns['6'];
	assert.equal(bucket.decodeSteps, 2);
	assert.equal(bucket.decodeTokens, 99);
	assert.equal(bucket.speedSamples, 1);
	assert.deepEqual(bucket.fastest, { step: 1, tokens: 20, decodeMs: MIN_SPEED_SAMPLE_MS });
	assert.deepEqual(bucket.slowest, bucket.fastest);
	// TTFT has no sustained-window threshold: both steps compare.
	assert.equal(bucket.ttftSamples, 2);
	assert.equal(bucket.ttftSampleMs, 1000);
	assert.deepEqual(bucket.fastestTtft, { step: 1, ms: 0 });
	assert.deepEqual(bucket.slowestTtft, { step: 0, ms: 1000 });
	assert.equal(bucket.speedSampleMs, MIN_SPEED_SAMPLE_MS);
	assert.equal(bucket.speedSampleTokens, 20);
});

test('a retry after the first token keeps totals but skips the range sample', () => {
	const state = fold([
		event('step/start', 0, { turn: 7, step: 0 }),
		event('assistant/attempt', 100, { turn: 7, step: 0, stream: [stream(100)] }),
		event('llm/retry', 150, { turn: 7, step: 0 }),
		event('llm/retry-started', 900, { turn: 7, step: 0, retry: 1 }),
		event('assistant/message', 2000, { turn: 7, step: 0, usage: { outputTokens: 50 } }),
		event('step/end', 2010, { turn: 7, step: 0 }),
	]);
	const bucket = state.turns['7'];
	assert.equal(bucket.decodeMs, 1900);
	assert.equal(bucket.decodeTokens, 50);
	assert.equal(bucket.decodeSteps, 1);
	assert.equal(bucket.speedSamples, 0);
	assert.equal(bucket.fastest, null);
	assert.equal(bucket.slowest, null);
	// The retry came after the first token, so TTFT remains comparable.
	assert.equal(bucket.ttftSamples, 1);
	assert.equal(bucket.ttftSampleMs, 100);
	assert.equal(bucket.speedSampleMs, 0);
	assert.equal(bucket.speedSampleTokens, 0);
	assert.deepEqual(bucket.fastestTtft, { step: 0, ms: 100 });
	assert.deepEqual(bucket.slowestTtft, { step: 0, ms: 100 });
});

test('a retry before any token leaves decode comparable but skips TTFT', () => {
	const state = fold([
		event('step/start', 0, { turn: 8, step: 0 }),
		event('llm/retry', 50, { turn: 8, step: 0 }),
		event('llm/retry-started', 400, { turn: 8, step: 0, retry: 1 }),
		event('assistant/attempt', 500, { turn: 8, step: 0, stream: [stream(1000)] }),
		event('assistant/message', 3000, { turn: 8, step: 0, usage: { outputTokens: 100 } }),
		event('step/end', 3010, { turn: 8, step: 0 }),
	]);
	const bucket = state.turns['8'];
	assert.equal(bucket.speedSamples, 1);
	assert.equal(bucket.speedSampleMs, 2000);
	assert.equal(bucket.speedSampleTokens, 100);
	assert.deepEqual(bucket.fastest, { step: 0, tokens: 100, decodeMs: 2000 });
	// The first token arrived only after the failed attempt and its backoff.
	assert.equal(bucket.ttftMs, 1000);
	assert.equal(bucket.ttftSteps, 1);
	assert.equal(bucket.ttftSamples, 0);
	assert.equal(bucket.ttftSampleMs, 0);
	assert.equal(bucket.fastestTtft, null);
	assert.equal(bucket.slowestTtft, null);
});

test('TTFT averages use the same samples as the range', () => {
	const state = fold([
		event('step/start', 0, { turn: 10, step: 1 }),
		event('llm/retry', 10, { turn: 10, step: 1 }),
		event('llm/retry-started', 100, { turn: 10, step: 1, retry: 1 }),
		event('assistant/attempt', 200, { turn: 10, step: 1, stream: [stream(20000)] }),
		event('assistant/message', 30000, { turn: 10, step: 1, usage: { outputTokens: 100 } }),
		event('step/end', 30010, { turn: 10, step: 1 }),
		event('step/start', 31000, { turn: 10, step: 2 }),
		event('assistant/attempt', 31100, { turn: 10, step: 2, stream: [stream(31600)] }),
		event('assistant/message', 35000, { turn: 10, step: 2, usage: { outputTokens: 100 } }),
		event('step/end', 35010, { turn: 10, step: 2 }),
		event('step/start', 36000, { turn: 10, step: 3 }),
		event('assistant/attempt', 36100, { turn: 10, step: 3, stream: [stream(36400)] }),
		event('assistant/message', 39000, { turn: 10, step: 3, usage: { outputTokens: 100 } }),
		event('step/end', 39010, { turn: 10, step: 3 }),
	]);
	const bucket = state.turns['10'];
	// The whole-turn totals still include the retried step (20s TTFT).
	assert.equal(bucket.ttftMs, 21000);
	assert.equal(bucket.ttftSteps, 3);
	// The compared/displayed average only uses the two clean samples.
	assert.equal(bucket.ttftSamples, 2);
	assert.equal(bucket.ttftSampleMs, 1000);
	assert.deepEqual(bucket.fastestTtft, { step: 3, ms: 400 });
	assert.deepEqual(bucket.slowestTtft, { step: 2, ms: 600 });
	const row = turnPerfProjectionDefinition.wire.view(state).turns[0];
	assert.equal(row.ttftSampleMs / row.ttftSamples, 500);
	assert.ok(row.fastestTtft.ms <= row.ttftSampleMs / row.ttftSamples);
	assert.ok(row.ttftSampleMs / row.ttftSamples <= row.slowestTtft.ms);
	turnPerfProjectionDefinition.wire.viewSchema.parse({ turns: [row] });
});

test('tool time is paired by callId and attributed to the calling turn', () => {
	const state = fold([
		event('tool/call', 100, { turn: 2, step: 0, callId: 'c1', name: 'bash', arguments: '{}' }),
		event('tool/result', 450, { turn: 2, step: 0, message: { source: { callId: 'c1' } } }),
	]);
	assert.equal(state.turns['2'].toolMs, 350);
	assert.deepEqual(state.pendingCalls, {});
	const empty = initState();
	const unmapped = apply(empty, event('tool/result', 1, {
		turn: 9, message: { source: { callId: 'constructor' } },
	}));
	assert.equal(unmapped, empty);
});

test('uninteresting events keep the state reference', () => {
	const state = initState();
	assert.equal(apply(state, event('system/message', 1, { turn: 1, step: 0 })), state);
	assert.equal(apply(state, event('llm/retry-started', 2, { turn: 1, step: 0 })), state);
});

test('view is sorted by turn and bounded to MAX_TURNS', () => {
	let state = initState();
	for (let turn = 0; turn < MAX_TURNS + 5; turn += 1) {
		state = apply(state, event('step/start', turn, { turn, step: 0 }));
		state = apply(state, event('step/end', turn + 1, { turn, step: 0 }));
	}
	const rows = turnPerfProjectionDefinition.wire.view(state).turns;
	assert.equal(rows.length, MAX_TURNS);
	assert.equal(rows[0].turn, 5);
	assert.equal(rows.at(-1).turn, MAX_TURNS + 4);
	assert.deepEqual(rows.map((row) => row.turn), [...rows.map((row) => row.turn)].sort((a, b) => a - b));
});

test('checkpoint validation rejects malformed state', () => {
	const definition = turnPerfProjectionDefinition;
	definition.stateSchema.parse(definition.init({}));
	definition.stateSchema.parse({
		turns: {},
		pendingCalls: {},
		openStep: {
			turn: 1,
			step: 1,
			startTime: 10,
			firstTokenTime: 5,
			retriedAfterToken: true,
			retriedBeforeToken: false,
		},
		lastTurn: 1,
	});
	assert.throws(() => definition.stateSchema.parse({ turns: {}, pendingCalls: [], openStep: null, lastTurn: null }));
	assert.throws(() => definition.stateSchema.parse({
		turns: { 1: { ...emptyBucket(1), steps: -1 } },
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
	assert.throws(() => definition.stateSchema.parse({
		turns: { 1: { ...emptyBucket(1), speedSamples: -1 } },
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
	// A retained sample must still carry a usable decode window.
	assert.throws(() => definition.stateSchema.parse({
		turns: {
			1: {
				...emptyBucket(1),
				fastest: { step: 0, tokens: 10, decodeMs: 0 },
				slowest: { step: 0, tokens: 10, decodeMs: 0 },
			},
		},
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
	// The pre-range checkpoint shape lacks the new fields and must not parse.
	assert.throws(() => definition.stateSchema.parse({
		turns: {
			1: {
				turn: 1, steps: 1, llmMs: 100, toolMs: 0, ttftMs: 10, ttftSteps: 1,
				decodeMs: 90, decodeTokens: 10, decodeSteps: 1,
			},
		},
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
	// A retained TTFT sample must carry a non-negative duration and a step.
	assert.throws(() => definition.stateSchema.parse({
		turns: {
			1: {
				...emptyBucket(1),
				fastestTtft: { step: 0, ms: -1 },
				slowestTtft: { step: 0, ms: -1 },
			},
		},
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
	// An open step without both retry flags is not a v3 checkpoint.
	assert.throws(() => definition.stateSchema.parse({
		turns: {},
		pendingCalls: {},
		openStep: {
			turn: 1,
			step: 1,
			startTime: 10,
			firstTokenTime: null,
			retriedAfterToken: false,
		},
		lastTurn: null,
	}));
});
