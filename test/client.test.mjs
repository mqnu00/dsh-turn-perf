import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

/**
 * Minimal element for the surfaces `client.js` touches: the path-slot anchors
 * it inserts and the parts of its running-strip node.
 */
function fakeElement(tagName = 'span') {
	return {
		tagName: String(tagName).toUpperCase(),
		className: '',
		dataset: {},
		style: {},
		textContent: '',
		title: '',
		hidden: false,
		children: [],
		parentNode: null,
		lastElementChild: null,
		setAttribute(name, value) { this[name] = value; },
		appendChild(child) {
			child.parentNode = this;
			this.children.push(child);
			this.lastElementChild = child;
			return child;
		},
		removeChild(child) {
			const index = this.children.indexOf(child);
			if (index >= 0) this.children.splice(index, 1);
			child.parentNode = null;
			this.lastElementChild = this.children.at(-1) ?? null;
			return child;
		},
		remove() { this.parentNode?.removeChild(this); },
	};
}

/** Minimal DOM surface so the portaled dialog, injected CSS, and strip can be exercised. */
globalThis.document = {
	body: fakeElement('body'),
	head: { appendChild: () => {} },
	documentElement: { dataset: {} },
	querySelector: () => null,
	createElement: (tag) => fakeElement(tag),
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
 * queue so the dialog can be rendered in its open state, and `useEffect` runs
 * its body once so the running-strip feed is written like a real commit would.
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
			useEffect: (fn) => { fn(); },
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
	assert.ok(dictionaries.turnPerf?.zh?.livePrevTip);
	assert.equal(effects.length, 3);
	const entry = registered['conversation.chat.assistant-actions']['dsh-turn-perf'];
	assert.ok(entry, 'turn-tail entry must be registered');
	assert.equal(entry.definition.locale, 'turnPerf');
	const presenter = registered['conversation.composer.dock']['dsh-turn-perf-live'];
	assert.ok(presenter, 'running-strip publisher must be registered');
	assert.equal(presenter.definition.locale, 'turnPerf');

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

/** One finalized Assistant node with durable timing and provider usage. */
function settledNode(step, options = {}) {
	const { reasoning = 100, text = 100, args = 0, tokens = 64, start = 0, first = 1620, end = 2664 } = options;
	return {
		kind: 'assistant',
		turn: 1,
		step,
		blocks: [
			{ kind: 'reasoning', text: 'x'.repeat(reasoning) },
			{ kind: 'text', text: 'y'.repeat(text) },
			...(args > 0 ? [{ kind: 'tool-call', argsRaw: 'z'.repeat(args) }] : []),
		],
		timing: { stepStartTime: start, firstTokenTime: first, completedTime: end },
		usage: { outputTokens: tokens },
	};
}

test('running digest reads the newest settled step and the live characters', () => {
	const api = loadClient().factory(fakeRequire());
	const digest = api._stripDigest({
		legacy: {
			nodes: [
				{ kind: 'user', turn: 1 },
				settledNode(1, { tokens: 32 }),
				settledNode(2),
			],
			partial: {
				turn: 2,
				step: 1,
				blocks: [{ kind: 'reasoning', text: 'abc' }, { kind: 'tool-call', argsRaw: '{"q":1}' }],
			},
		},
	});
	assert.equal(digest.prev.turn, 1);
	assert.equal(digest.prev.step, 2);
	assert.equal(digest.prev.ttftMs, 1620);
	assert.equal(digest.prev.decodeMs, 1044);
	assert.equal(digest.prev.tokens, 64);
	assert.ok(Math.abs(digest.prev.tps - 64 / 1.044) < 1e-9);
	assert.deepEqual(digest.live, { turn: 2, step: 1, chars: 10 });
	// 200 characters over 64 tokens plus 200 over 32 → 400 / 96.
	assert.ok(Math.abs(digest.charsPerToken - 400 / 96) < 1e-9);
});

test('running digest ignores interrupted steps and short decode windows', () => {
	const api = loadClient().factory(fakeRequire());
	const interrupted = { ...settledNode(1), timing: undefined, usage: undefined, interrupted: true };
	const burst = settledNode(2, { first: 5000, end: 5178, tokens: 79 });
	const digest = api._stripDigest({ legacy: { nodes: [interrupted, burst], partial: null } });
	assert.equal(digest.prev.step, 2);
	assert.equal(digest.prev.ttftMs, 5000);
	assert.equal(digest.prev.tps, null, 'a 178 ms window is a chunk burst, not a rate');
	assert.equal(digest.live, null);
	// Calibration still uses that step's characters and tokens.
	assert.ok(Math.abs(digest.charsPerToken - 200 / 79) < 1e-9);

	const empty = api._stripDigest({ legacy: { nodes: [interrupted], partial: null } });
	assert.equal(empty.prev, null);
	assert.equal(empty.live, null);
	assert.equal(empty.charsPerToken, 2.5, 'no settled usage falls back to the constant');
});

test('running strip paints the previous step beside the clock label', () => {
	const api = loadClient().factory(fakeRequire());
	const globe = (key, params = {}) => ({
		livePrev: 'Last step',
		liveNow: 'This step',
		liveTtft: 'TTFT {value}',
		liveSpeed: '{tps} tok/s',
		liveNowSpeed: '~{tps} tok/s',
		liveTokens: '{count} tok out',
		liveDecode: 'decode {value}',
		livePrevTip: 'Previous step (step {step}): {detail}',
		liveNowTip: 'This step: ~{tps} tok/s from {ratio} chars/token',
		liveUsage: 'Usage {value} tok',
		liveUsageTip: 'This turn: {total} tok = {input} in + {cacheRead} cache read + {cacheWrite} cache write + {output} out (out includes {live} est) · {session} session',
		liveUsageTipOutputOnly: 'This turn: {total} tok, output only · {session} session',
	}[key].replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name]))));

	const running = fakeElement('div');
	const content = running.appendChild(fakeElement('span'));
	const original = document.querySelector;
	document.querySelector = (selector) => (selector === '[data-chat-running]' ? running : null);
	try {
		api._stripFeed.digest = api._stripDigest({ legacy: { nodes: [settledNode(2)], partial: null } });
		api._stripFeed.t = globe;
		assert.equal(api._paintStrip(1000), true);
		const strip = content.lastElementChild;
		assert.equal(strip.className, 'dtp_live');
		assert.equal(strip.children[0].textContent, 'Last step TTFT 1.62s · 61.3 tok/s');
		assert.equal(strip.children[1].textContent, '');
		assert.equal(strip.children[2].hidden, true);
		assert.match(strip.title, /Previous step \(step 2\): TTFT 1\.62s · 61\.3 tok\/s · 64 tok out · decode 1\.04s/);

		// Two samples 500 ms apart: 200 characters → 400 chars/s over 3.125 chars/token.
		api._stripFeed.digest = api._stripDigest({
			legacy: { nodes: [settledNode(2)], partial: { turn: 2, step: 1, blocks: [{ kind: 'reasoning', text: 'a'.repeat(50) }] } },
		});
		api._paintStrip(1200);
		assert.equal(strip.children[2].hidden, true, 'one sample is not a rate yet');
		api._stripFeed.digest = api._stripDigest({
			legacy: { nodes: [settledNode(2)], partial: { turn: 2, step: 1, blocks: [{ kind: 'reasoning', text: 'a'.repeat(250) }] } },
		});
		api._paintStrip(1700);
		assert.equal(strip.children[1].textContent, '·');
		assert.equal(strip.children[2].hidden, false);
		assert.equal(strip.children[2].textContent, 'This step ~128 tok/s');
		assert.match(strip.title, /This step: ~128 tok\/s from 3\.1 chars\/token/);
		// No token-usage projection → output-only fallback for the open turn.
		assert.equal(strip.children[4].textContent, 'Usage 80 tok');
		assert.equal(strip.children[3].textContent, '·');

		// A stall keeps the last rate, then the sliding window pulls it down.
		api._paintStrip(3400);
		assert.equal(strip.children[2].textContent, 'This step ~76.8 tok/s');

		// No anchor and no digest both take the strip off screen.
		api._stripFeed.digest = null;
		assert.equal(api._paintStrip(3600), false);
		assert.equal(content.children.length, 0);
	} finally {
		document.querySelector = original;
		api._stripFeed.digest = null;
		api._stripFeed.t = null;
	}
});

test('running strip publisher feeds the presenter and renders nothing', () => {
	const api = loadClient().factory(fakeRequire());
	const { ctx, registered } = fakeContext();
	api.apply(ctx);
	const entry = registered['conversation.composer.dock']['dsh-turn-perf-live'];
	const snapshot = {
		legacy: {
			nodes: [settledNode(1)],
			partial: { turn: 2, step: 1, blocks: [{ kind: 'reasoning', text: 'hello' }] },
		},
	};
	const element = entry.component({
		useChat: (selector) => selector(snapshot),
		useProjection: (key) => (key === 'tokenUsage'
			? { uncachedInputTokens: 900, cacheReadTokens: 300000, cacheWriteTokens: 0, outputTokens: 120000 }
			: { turns: [{ turn: 2, ttftSamples: 2, ttftSampleMs: 5000, speedSamples: 2, speedSampleMs: 2000, speedSampleTokens: 220, decodeTokens: 4000 }] }),
		t: (key) => key,
	});
	assert.equal(element, null);
	assert.equal(document.documentElement.dataset.turnPerfReady, '1');
	assert.deepEqual(api._stripFeed.average, { turn: 2, ttftMs: 2500, tps: 110, steps: 2, tokens: 4000 });
	assert.equal(api._stripFeed.average.tokens, 4000);
	assert.deepEqual(api._stripFeed.sessionUsage, {
		uncachedInputTokens: 900,
		cacheReadTokens: 300000,
		cacheWriteTokens: 0,
		outputTokens: 120000,
	});
	assert.equal(api._stripFeed.digest.prev.step, 1);
	assert.deepEqual(api._stripFeed.digest.live, { turn: 2, step: 1, chars: 5 });
	// Without a Chat or projection seat the feed stays empty instead of throwing.
	assert.equal(entry.component({ t: (key) => key }), null);
	api._stripFeed.digest = null;
	api._stripFeed.t = null;
	api._stripFeed.sessionUsage = null;
	api._resetUsageBaseline();
});

test('a stalled stream drops the live half instead of a zero rate', () => {
	const api = loadClient().factory(fakeRequire());
	const running = fakeElement('div');
	const content = running.appendChild(fakeElement('span'));
	const original = document.querySelector;
	document.querySelector = (selector) => (selector === '[data-chat-running]' ? running : null);
	try {
		api._stripFeed.t = (key, params = {}) => `${key}${params.tps === undefined ? '' : ` ${params.tps}`}`;
		const live = { turn: 1, step: 2, blocks: [{ kind: 'text', text: 'a'.repeat(60) }] };
		api._stripFeed.digest = api._stripDigest({ legacy: { nodes: [settledNode(1)], partial: live } });
		api._paintStrip(1000);
		api._paintStrip(1600);
		const strip = content.lastElementChild;
		assert.equal(strip.children[2].hidden, true, 'no growth is not a rate');
		assert.equal(strip.children[1].textContent, '·', 'the usage segment keeps its own separator');
		assert.equal(strip.children[4].hidden, false, 'the usage count still shows');
	} finally {
		document.querySelector = original;
		api._stripFeed.digest = null;
		api._stripFeed.t = null;
	}
});

test('compact token counts pick a readable unit', () => {
	const api = loadClient().factory(fakeRequire());
	const format = api._formatCompactTokens;
	assert.equal(format(0), '0');
	assert.equal(format(940), '940');
	assert.equal(format(1240), '1.2k');
	assert.equal(format(12407), '12.4k');
	assert.equal(format(155000), '155k');
	assert.equal(format(1280000), '1.28m');
	assert.equal(format(25100000), '25.1m');
});

test('turn average skips rows that have no clean samples', () => {
	const api = loadClient().factory(fakeRequire());
	assert.equal(api._turnStatsOf(undefined), null);
	assert.equal(api._turnStatsOf({ turns: [] }), null);
	assert.equal(api._turnStatsOf({ turns: [{ turn: 1, ttftSamples: 0, speedSamples: 0 }] }), null);
	const average = api._turnStatsOf({ turns: [
		{ turn: 1, ttftSamples: 0, ttftSampleMs: 0, speedSamples: 0, speedSampleMs: 0, speedSampleTokens: 0 },
		{ turn: 2, ttftSamples: 2, ttftSampleMs: 4000, speedSamples: 2, speedSampleMs: 2000, speedSampleTokens: 200, decodeTokens: 200 },
	] });
	assert.deepEqual(average, { turn: 2, ttftMs: 2000, tps: 100, steps: 2, tokens: 200 });
});

test('the left half falls back to the turn average when a step has no timestamps', () => {
	const api = loadClient().factory(fakeRequire());
	const running = fakeElement('div');
	const content = running.appendChild(fakeElement('span'));
	const original = document.querySelector;
	document.querySelector = (selector) => (selector === '[data-chat-running]' ? running : null);
	const tr = (key, params = {}) => ({
		livePrev: 'Last step',
		liveTurn: 'This turn',
		liveNow: 'This step',
		liveTtft: 'TTFT {value}',
		liveSpeed: '{tps} tok/s',
		liveNowSpeed: '~{tps} tok/s',
		liveTokens: '{count} tok out',
		liveDecode: 'decode {value}',
		livePrevTip: 'Previous step (step {step}): {detail}',
		liveTurnTip: "This turn's average ({steps} samples): {detail}",
		liveNowTip: 'This step: ~{tps} tok/s from {ratio} chars/token',
		liveUsage: 'Usage {value} tok',
		liveUsageTip: 'This turn: {total} tok = {input} in + {cacheRead} cache read + {cacheWrite} cache write + {output} out (out includes {live} est) · {session} session',
		liveUsageTipOutputOnly: 'This turn: {total} tok, output only · {session} session',
	}[key].replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name]))));
	try {
		api._stripFeed.t = tr;
		api._stripFeed.sessionUsage = null;
		api._resetUsageBaseline();
		// A step that settled while this browser was connected, then a reconnect
		// wiped every first-token timestamp: the exact reading disappears.
		const untimed = {
			kind: 'assistant', turn: 1, step: 2,
			blocks: [{ kind: 'reasoning', text: 'x'.repeat(60) }],
			timing: { stepStartTime: null, firstTokenTime: null, completedTime: 5000 },
			usage: { outputTokens: 40 },
		};
		api._stripFeed.digest = api._stripDigest({
			legacy: { nodes: [untimed], partial: { turn: 1, step: 3, blocks: [{ kind: 'reasoning', text: 'a'.repeat(120) }] } },
		});
		assert.equal(api._stripFeed.digest.prev, null, 'untimed nodes cannot produce a step reading');
		api._stripFeed.average = { turn: 1, ttftMs: 2400, tps: 126.5, steps: 2, tokens: 9000 };
		api._paintStrip(1000);
		const strip = content.lastElementChild;
		assert.equal(strip.children[0].textContent, 'This turn TTFT 2.40s · 127 tok/s');
		assert.equal(strip.children[0].hidden, false);
		assert.equal(strip.children[2].hidden, true, 'one character sample is not a rate yet');
		assert.match(strip.title, /This turn's average \(2 samples\)/);

		// Once the open step streams for half a second, both halves share the row.
		api._stripFeed.digest = api._stripDigest({
			legacy: { nodes: [untimed], partial: { turn: 1, step: 3, blocks: [{ kind: 'reasoning', text: 'a'.repeat(600) }] } },
		});
		api._paintStrip(1600);
		assert.equal(strip.children[0].textContent, 'This turn TTFT 2.40s · 127 tok/s', 'the left half stays put');
		assert.equal(strip.children[1].textContent, '·');
		assert.equal(strip.children[2].hidden, false);
		assert.match(strip.children[2].textContent, /^This step ~\d+(\.\d)? tok\/s$/);

		// A step with timestamps wins over the average as soon as one exists.
		api._stripFeed.digest = api._stripDigest({
			legacy: { nodes: [untimed, settledNode(3)], partial: { turn: 1, step: 4, blocks: [{ kind: 'reasoning', text: 'b'.repeat(200) }] } },
		});
		api._paintStrip(2000);
		assert.equal(strip.children[0].textContent, 'Last step TTFT 1.62s · 61.3 tok/s');
		assert.doesNotMatch(strip.title, /average/);
	} finally {
		document.querySelector = original;
		api._stripFeed.digest = null;
		api._stripFeed.average = null;
		api._stripFeed.t = null;
	}
});

test('usage counts uncached input and cache reads, not just output', () => {
	const store = new Map();
	globalThis.sessionStorage = {
		getItem: (key) => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => { store.set(key, value); },
	};
	try {
		const before = { uncachedInputTokens: 1000, cacheReadTokens: 200000, cacheWriteTokens: 0, outputTokens: 5000 };
		const after = { uncachedInputTokens: 3000, cacheReadTokens: 900000, cacheWriteTokens: 0, outputTokens: 12000 };

		const first = loadClient().factory(fakeRequire());
		first._stripFeed.sessionId = 's1';
		assert.equal(first._turnUsageOf(7, before).total, 0, 'the first sight of a turn is the baseline');
		const turn = first._turnUsageOf(7, after);
		assert.equal(turn.total, 2000 + 700000 + 7000);
		assert.deepEqual(turn.parts, {
			uncachedInputTokens: 2000,
			cacheReadTokens: 700000,
			cacheWriteTokens: 0,
			outputTokens: 7000,
		});

		// A reload restores the persisted baseline instead of starting over.
		const reloaded = loadClient().factory(fakeRequire());
		reloaded._stripFeed.sessionId = 's1';
		assert.equal(reloaded._turnUsageOf(7, after).total, 709000);
		// A new turn rebases on its own first sight.
		assert.equal(reloaded._turnUsageOf(8, after).total, 0);
	} finally {
		delete globalThis.sessionStorage;
	}
});

test('the usage segment shows the billed total with its breakdown', () => {
	const api = loadClient().factory(fakeRequire());
	api._stripFeed.sessionId = null;
	api._resetUsageBaseline();
	const running = fakeElement('div');
	const content = running.appendChild(fakeElement('span'));
	const original = document.querySelector;
	document.querySelector = (selector) => (selector === '[data-chat-running]' ? running : null);
	const tr = (key, params = {}) => ({
		livePrev: 'Last step',
		liveTurn: 'This turn',
		liveNow: 'This step',
		liveTtft: 'TTFT {value}',
		liveSpeed: '{tps} tok/s',
		liveNowSpeed: '~{tps} tok/s',
		liveTokens: '{count} tok out',
		liveDecode: 'decode {value}',
		livePrevTip: 'Previous step (step {step}): {detail}',
		liveTurnTip: "This turn's average ({steps} samples): {detail}",
		liveNowTip: 'This step: ~{tps} tok/s from {ratio} chars/token',
		liveUsage: 'Usage {value} tok',
		liveUsageTip: 'This turn: {total} tok = {input} in + {cacheRead} cache read + {cacheWrite} cache write + {output} out (out includes {live} est) · {session} session',
		liveUsageTipOutputOnly: 'This turn: {total} tok, output only · {session} session',
	}[key].replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name]))));
	try {
		api._stripFeed.t = tr;
		// A turn that is streaming its second step; its first step already settled.
		const digest = api._stripDigest({ legacy: {
			nodes: [settledNode(1)],
			partial: { turn: 7, step: 2, blocks: [{ kind: 'reasoning', text: '' }] },
		} });
		api._stripFeed.digest = digest;
		api._stripFeed.sessionUsage = { uncachedInputTokens: 1000, cacheReadTokens: 200000, cacheWriteTokens: 0, outputTokens: 5000 };
		api._paintStrip(1000);
		let strip = content.lastElementChild;
		assert.equal(strip.children[4].hidden, true, 'the baseline paint has no turn usage yet');

		api._stripFeed.sessionUsage = { uncachedInputTokens: 3000, cacheReadTokens: 900000, cacheWriteTokens: 0, outputTokens: 12000 };
		api._paintStrip(1200);
		strip = content.lastElementChild;
		assert.equal(strip.children[4].hidden, false);
		assert.equal(strip.children[4].textContent, 'Usage 709k tok');
		assert.match(strip.title, /This turn: 709,000 tok = 2,000 in \+ 700,000 cache read \+ 0 cache write \+ 7,000 out/);
		assert.match(strip.title, /915,000 session/);
	} finally {
		document.querySelector = original;
		api._stripFeed.digest = null;
		api._stripFeed.t = null;
		api._stripFeed.sessionUsage = null;
		api._resetUsageBaseline();
	}
});
