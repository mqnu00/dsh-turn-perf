import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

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

const fakeReact = (name) => {
	if (name === 'react') return { createElement: (...args) => args };
	throw new Error(`unexpected require: ${name}`);
};

test('client module registers locale and one turn-tail entry', () => {
	const module = loadClient();
	assert.equal(module.id, 'dsh-turn-perf');
	const api = module.factory(fakeReact);
	assert.deepEqual(api.inject, ['slots', 'locale']);

	const { ctx, registered, dictionaries, effects } = fakeContext();
	api.apply(ctx);
	assert.ok(dictionaries.turnPerf?.zh?.label);
	assert.ok(dictionaries.turnPerf?.en?.label);
	assert.equal(effects.length, 1);
	const entry = registered['conversation.chat.turnTail']['dsh-turn-perf'];
	assert.ok(entry, 'turn-tail entry must be registered');
	assert.equal(entry.definition.locale, 'turnPerf');

	const t = (key, params = {}) => dictionaries.turnPerf.en[key]
		.replace('{value}', params.value ?? '')
		.replace('{tps}', params.tps ?? '')
		.replace('{count}', params.count ?? '');
	const useProjection = () => ({ turns: [
		{ turn: 1, steps: 1, llmMs: 800, toolMs: 0, ttftMs: 200, ttftSteps: 1,
			decodeMs: 600, decodeTokens: 75, decodeSteps: 1, tps: 125 },
	] });
	// The real slot owner supplies a TurnLocation object, not a bare number.
	const turnLocation = { turn: 1, status: 'closed', steps: [], start: undefined, end: undefined, data: {} };
	const element = entry.component({ turn: turnLocation, useProjection, t });
	assert.equal(element[0], 'span');
	assert.equal(element[1]['data-turn-perf'], 1);
	const text = JSON.stringify(element);
	assert.match(text, /TTFT 200ms/);
	assert.match(text, /125 tok\/s/);
	assert.match(text, /75 tok/);
	assert.equal(entry.component({ turn: 1, useProjection, t })[1]['data-turn-perf'], 1);
});

test('client renders nothing without a projection row', () => {
	const api = loadClient().factory(fakeReact);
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
