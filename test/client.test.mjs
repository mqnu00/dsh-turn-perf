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
	createElement: () => ({ dataset: {}, style: {}, textContent: '', remove: () => {} }),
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
			Fragment: 'fragment',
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
	const entry = registered['conversation.chat.assistant-actions']['dsh-turn-perf'];
	assert.ok(entry, 'turn-tail entry must be registered');
	assert.equal(entry.definition.locale, 'turnPerf');

	const t = (key, params = {}) => dictionaries.turnPerf.en[key]
		.replace('{value}', params.value ?? '')
		.replace('{tps}', params.tps ?? '')
		.replace('{count}', params.count ?? '')
		.replace('{step}', params.step ?? '')
		.replace('{retried}', params.retried ?? '');
	const useProjection = () => ({ turns: [
		{ turn: 1, steps: 3, llmMs: 800, toolMs: 120, ttftMs: 423192, ttftSteps: 3,
			ttftSamples: 2, ttftSampleMs: 200,
			fastestTtft: { step: 1, ms: 40 },
			slowestTtft: { step: 3, ms: 160 },
			decodeMs: 600, decodeTokens: 1234, decodeSteps: 3, tps: 125,
			speedSamples: 2, speedSampleMs: 4550, speedSampleTokens: 760,
			fastest: { step: 1, tokens: 640, decodeMs: 2050, tps: 312.195 },
			slowest: { step: 3, tokens: 120, decodeMs: 2500, tps: 48 } },
	] });
	// The action-row slot supplies a message id; the turn is resolved from Chat.
	const useChat = (selector) => selector({
		legacy: { nodes: [{ kind: 'assistant', messageId: 'm1', turn: 1 }] },
	});
	const element = entry.component({ messageId: 'm1', useChat, useProjection, t });
	assert.equal(element[0], 'fragment');
	const pill = element[3];
	assert.equal(pill[0], 'span');
	assert.equal(pill[1]['data-turn-perf'], 1);

	const trigger = pill[2];
	assert.equal(trigger[0], 'button');
	assert.equal(trigger[1]['aria-haspopup'], 'dialog');
	assert.match(JSON.stringify(trigger), /Turn 167 tok\/s/);

	// Open state: the dialog must contain TTFT and token output speed rows.
	const openModule = loadClient();
	const openApi = openModule.factory(fakeRequire([true, null]));
	const openCtx = fakeContext();
	openApi.apply(openCtx.ctx);
	const openEntry = openCtx.registered['conversation.chat.assistant-actions']['dsh-turn-perf'];
	const openElement = openEntry.component({ messageId: 'm1', useChat, useProjection, t });
	const text = JSON.stringify(openElement);
	assert.match(text, /Avg time to first token/);
	// 100ms is the clean-sample average; 141.06s would be the raw one.
	assert.match(text, /100ms/);
	assert.doesNotMatch(text, /141\.06s/);
	assert.match(text, /2 steps \(\+1 retried excluded\)/);
	assert.match(text, /Fastest TTFT/);
	assert.match(text, /Slowest TTFT/);
	assert.match(text, /40ms \(step 1\)/);
	assert.match(text, /160ms \(step 3\)/);
	assert.match(text, /167 tok\/s/);
	assert.doesNotMatch(text, /125 tok\/s/);
	assert.match(text, /1,234 tok/);
	assert.match(text, /Tool time/);
	assert.match(text, /Output speed/);
	assert.match(text, /Output tokens/);
	assert.match(text, /TTFT samples/);
	assert.match(text, /Fastest output speed/);
	assert.match(text, /Slowest output speed/);
	assert.match(text, /312 tok\/s \(step 1 · 640 tok\)/);
	assert.match(text, /48\.0 tok\/s \(step 3 · 120 tok\)/);
	assert.doesNotMatch(text, /\{count\}/);
	assert.doesNotMatch(text, /\{tps\}/);
	assert.doesNotMatch(text, /\{step\}/);
	assert.doesNotMatch(text, /\{value\}/);
	assert.doesNotMatch(text, /\{retried\}/);
});

test('range rows need two usable samples', () => {
	const t = (key, params = {}) => {
		const dictionary = {
			label: 'Turn performance',
			speedLabel: 'Output speed',
			fastest: 'Fastest output speed',
			slowest: 'Slowest output speed',
			rangeValue: '{tps} tok/s (step {step} · {count} tok)',
			fastestTtft: 'Fastest TTFT',
			slowestTtft: 'Slowest TTFT',
			ttftRangeValue: '{value} (step {step})',
			samplesWithRetry: '{count} steps (+{retried} retried excluded)',
		};
		return (dictionary[key] ?? key)
			.replace('{value}', params.value ?? '')
			.replace('{tps}', params.tps ?? '')
			.replace('{count}', params.count ?? '')
			.replace('{step}', params.step ?? '')
			.replace('{retried}', params.retried ?? '');
	};
	const useChat = (selector) => selector({
		legacy: { nodes: [{ kind: 'assistant', messageId: 'm1', turn: 1 }] },
	});
	/** Render the dialog open for one projection value in a fresh module instance. */
	const renderOpen = (projection) => {
		const api = loadClient();
		const { ctx, registered } = fakeContext();
		api.factory(fakeRequire([true, null])).apply(ctx);
		const component = registered['conversation.chat.assistant-actions']['dsh-turn-perf'].component;
		return component({ messageId: 'm1', useChat, t, useProjection: () => projection });
	};
	const row = {
		turn: 1, steps: 2, llmMs: 900, toolMs: 0, ttftMs: 200, ttftSteps: 2,
		ttftSamples: 1, ttftSampleMs: 100,
		fastestTtft: { step: 1, ms: 100 },
		slowestTtft: { step: 1, ms: 100 },
		decodeMs: 700, decodeTokens: 500, decodeSteps: 2, tps: 714,
		speedSamples: 1, speedSampleMs: 700, speedSampleTokens: 500,
		fastest: { step: 1, tokens: 500, decodeMs: 700, tps: 714 },
		slowest: { step: 1, tokens: 500, decodeMs: 700, tps: 714 },
	};
	const single = JSON.stringify(renderOpen({ turns: [row] }));
	assert.match(single, /Output speed/);
	assert.doesNotMatch(single, /Fastest output speed/);
	assert.doesNotMatch(single, /Slowest output speed/);
	assert.doesNotMatch(single, /Fastest TTFT/);
	assert.doesNotMatch(single, /Slowest TTFT/);

	// A Host that predates the range fields must keep rendering the old dialog.
	const legacyRow = { ...row };
	for (const key of [
		'fastest', 'slowest', 'speedSamples', 'speedSampleMs', 'speedSampleTokens',
		'fastestTtft', 'slowestTtft', 'ttftSamples', 'ttftSampleMs',
	]) {
		delete legacyRow[key];
	}
	const legacy = JSON.stringify(renderOpen({ turns: [legacyRow] }));
	assert.match(legacy, /Output speed/);
	assert.doesNotMatch(legacy, /Fastest output speed/);
	assert.doesNotMatch(legacy, /Slowest output speed/);
	assert.doesNotMatch(legacy, /Fastest TTFT/);
	assert.doesNotMatch(legacy, /Slowest TTFT/);
});

test('portal container is inserted between the usage pill and the clock', () => {
	const api = loadClient().factory(fakeRequire());
	const inserted = [];
	const clock = { id: 'clock' };
	const endInfo = {
		lastElementChild: clock,
		insertBefore: (node, ref) => inserted.push([node, ref]),
		appendChild: (node) => inserted.push([node, null]),
	};
	const actions = {
		lastElementChild: endInfo,
		querySelector: (selector) => (selector === '[data-clock="end"]' ? actions : null),
	};
	const tail = { querySelector: (selector) => (selector === '[data-clock="end"]' ? actions : null) };
	const placeholder = { closest: (selector) => (selector === '[data-turn-tail]' ? tail : null) };

	const container = api._mountTargetFrom(placeholder);
	assert.ok(container);
	assert.equal(container.className, 'dtp_slot');
	assert.equal(container.style.display, 'inline-flex');
	assert.equal(inserted.length, 1);
	assert.equal(inserted[0][0], container);
	assert.equal(inserted[0][1], clock);
	assert.equal(api._mountTargetFrom(null), null);
});

test('re-anchor finds a fresh action row after a reconnect', () => {
	const api = loadClient().factory(fakeRequire());
	const inserted = [];
	const clock = { id: 'clock' };
	const endInfo = {
		lastElementChild: clock,
		insertBefore: (node, ref) => inserted.push([node, ref]),
		appendChild: (node) => inserted.push([node, null]),
	};
	const actions = {
		lastElementChild: endInfo,
		querySelector: (selector) => (selector === '[data-clock="end"]' ? actions : null),
	};
	const tail = { querySelector: (selector) => (selector === '[data-clock="end"]' ? actions : null) };
	const original = document.querySelector;
	document.querySelector = (selector) => (selector === '[data-turn-tail="7"]' ? tail : null);
	try {
		const container = api._mountTargetFor(7);
		assert.ok(container);
		assert.equal(container.className, 'dtp_slot');
		assert.equal(inserted.length, 1);
		assert.equal(inserted[0][1], clock);
	} finally {
		document.querySelector = original;
	}
});

test('component stays mounted across a projection gap', () => {
	const api = loadClient().factory(fakeRequire());
	const { ctx, registered } = fakeContext();
	api.apply(ctx);
	const component = registered['conversation.chat.assistant-actions']['dsh-turn-perf'].component;
	const t = (key) => key;
	const useChat = (selector) => selector({ legacy: { nodes: [{ kind: 'assistant', messageId: 'm5', turn: 5 }] } });
	const props = { messageId: 'm5', useChat, t };
	assert.equal(component({ ...props, useProjection: () => undefined }), null);
	const restored = component({
		...props,
		useProjection: () => ({ turns: [
			{ turn: 5, steps: 1, llmMs: 20, toolMs: 0, ttftMs: 10, ttftSteps: 1,
				decodeMs: 10, decodeTokens: 10, decodeSteps: 1, tps: 1 },
		] }),
	});
	assert.ok(restored);
});

test('client renders nothing without a projection row', () => {
	const api = loadClient().factory(fakeRequire());
	const { ctx, registered } = fakeContext();
	api.apply(ctx);
	const component = registered['conversation.chat.assistant-actions']['dsh-turn-perf'].component;
	const t = (key) => key;
	const useChat = (selector) => selector({ legacy: { nodes: [{ kind: 'assistant', messageId: 'm4', turn: 4 }] } });
	assert.equal(component({ messageId: 'm4', useChat, useProjection: () => ({ turns: [] }), t }), null);
	assert.equal(component({ messageId: 'm4', useChat, useProjection: undefined, t }), null);
	assert.equal(component({ messageId: 'm4', useChat, useProjection: () => undefined, t }), null);
	assert.equal(component({ messageId: undefined, useChat, useProjection: () => ({ turns: [] }), t }), null);
});
