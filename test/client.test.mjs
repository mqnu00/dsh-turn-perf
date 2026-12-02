import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

/** Minimal DOM surface so the portaled dialog and injected CSS can be exercised. */
globalThis.document = {
	body: {},
	head: { appendChild: () => {} },
	documentElement: {},
	querySelector: () => null,
	createElement: () => ({ dataset: {}, textContent: '', remove: () => {} }),
	addEventListener: () => {},
	removeEventListener: () => {},
};

/** Load the hand-written browser module with a fake module loader. */
function loadClient() {
	let loaded;
	const window = { __ModuleLoader__: { load: (module) => { loaded = module; } } };
	new Function('window', source)(window);
	assert.ok(loaded, 'client.js must call __ModuleLoader__.load');
	return loaded;
}

/** Minimal fake Client context: records locale dictionaries and slot entries. */
function fakeContext() {
	const registered = {};
	const dictionaries = {};
	const effects = [];
	const ctx = {
		effect: (fn, label) => { effects.push(label); return fn(); },
		locale: { register: (ns, dict) => { dictionaries[ns] = dict; } },
		slots: {
			inject: (_slot, factory) => factory(),
			register: (definition, component) => {
				registered[definition.name] = registered[definition.name] ?? {};
				registered[definition.name][definition.id] = { definition, component };
			},
		},
	};
	return { ctx, registered, dictionaries, effects };
}

/**
 * Fake React: hooks are inert (no DOM in these tests), `useState` consumes a
 * queue so the dialog can be rendered in its open state.
 */
function fakeRequire(states = [false, null]) {
	const queue = [...states];
	return (name) => {
		if (name === 'react') return {
			createElement: (...args) => args,
			useState: (initial) => [queue.shift() ?? (typeof initial === 'function' ? initial() : initial), () => {}],
			useRef: (value) => ({ current: value }),
			useLayoutEffect: () => {},
			useEffect: () => {},
		};
		if (name === 'react-dom') return { createPortal: (children) => children };
		throw new Error(`unexpected require: ${name}`);
	};
}

test('client module registers locale, scoped styles and one turn-tail entry', () => {
	const module = loadClient();
	assert.equal(module.id, 'dsh-turn-perf');
	const api = module.factory(fakeRequire());
	assert.deepEqual(api.inject, ['slots', 'locale']);

	const { ctx, registered, dictionaries, effects } = fakeContext();
	api.apply(ctx);
	assert.ok(dictionaries.turnPerf?.zh?.ttft);
	assert.ok(dictionaries.turnPerf?.en?.speed);
	assert.equal(effects.length, 2);
	const entry = registered['conversation.chat.turnTail']['dsh-turn-perf'];
	assert.ok(entry, 'turn-tail entry must be registered');
	assert.equal(entry.definition.locale, 'turnPerf');

	const t = (key, params = {}) => dictionaries.turnPerf.en[key]
		.replace('{value}', params.value ?? '')
		.replace('{tps}', params.tps ?? '')
		.replace('{count}', params.count ?? '');
	const useProjection = () => ({ turns: [
		{ turn: 1, steps: 3, llmMs: 800, toolMs: 120, ttftMs: 200, ttftSteps: 2,
			decodeMs: 600, decodeTokens: 1234, decodeSteps: 3, tps: 125 },
	] });
	// The real slot owner supplies a TurnLocation object, not a bare number.
	const turnLocation = { turn: 1, status: 'closed', steps: [], start: undefined, end: undefined, data: {} };
	const element = entry.component({ turn: turnLocation, useProjection, t });
	assert.equal(element[0], 'span');
	assert.equal(element[1]['data-turn-perf'], 1);

	const trigger = element[2];
	assert.equal(trigger[0], 'button');
	assert.equal(trigger[1]['aria-haspopup'], 'dialog');
	assert.match(JSON.stringify(trigger), /Turn 125 tok\/s/);

	// Open state: the dialog must contain TTFT and token output speed rows.
	const openModule = loadClient();
	const openApi = openModule.factory(fakeRequire([true, null]));
	const openCtx = fakeContext();
	openApi.apply(openCtx.ctx);
	const openEntry = openCtx.registered['conversation.chat.turnTail']['dsh-turn-perf'];
	const openElement = openEntry.component({ turn: turnLocation, useProjection, t });
	const text = JSON.stringify(openElement);
	assert.match(text, /Avg time to first token/);
	assert.match(text, /100ms/);
	assert.match(text, /125 tok\/s/);
	assert.match(text, /1,234 tok/);
	assert.match(text, /Tool time/);
	assert.match(text, /Output speed/);
	assert.match(text, /Output tokens/);
	assert.match(text, /TTFT samples/);
	assert.doesNotMatch(text, /\{count\}/);
	assert.doesNotMatch(text, /\{tps\}/);
});

test('client renders nothing without a projection row', () => {
	const api = loadClient().factory(fakeRequire());
	const { ctx, registered } = fakeContext();
	api.apply(ctx);
	const component = registered['conversation.chat.turnTail']['dsh-turn-perf'].component;
	const t = (key) => key;
	const location = { turn: 4 };
	assert.equal(component({ turn: location, useProjection: () => ({ turns: [] }), t }), null);
	assert.equal(component({ turn: location, useProjection: undefined, t }), null);
	assert.equal(component({ turn: location, useProjection: () => undefined, t }), null);
	assert.equal(component({ turn: undefined, useProjection: () => ({ turns: [] }), t }), null);
});
