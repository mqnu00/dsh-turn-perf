import test from 'node:test';
import assert from 'node:assert/strict';
import {
	MAX_TURNS,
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
		decodeMs: 800,
		decodeTokens: 100,
		decodeSteps: 1,
	});
	const view = turnPerfProjectionDefinition.wire.view(state);
	assert.equal(view.turns[0].tps, 125);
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
	assert.equal(bucket.decodeMs, 260); // step 0: 60ms, step 1: 200ms
	assert.equal(bucket.decodeTokens, 30);
	assert.equal(bucket.llmMs, 400);
	assert.equal(bucket.steps, 2);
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
	assert.throws(() => definition.stateSchema.parse({ turns: {}, pendingCalls: [], openStep: null, lastTurn: null }));
	assert.throws(() => definition.stateSchema.parse({
		turns: { 1: { ...emptyBucket(1), steps: -1 } },
		pendingCalls: {},
		openStep: null,
		lastTurn: null,
	}));
});
