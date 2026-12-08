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
			ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
				name: 'conversation.chat.assistant-actions',
				id: 'dsh-turn-perf',
				order: 40,
				locale: NS,
			}, TurnPerfPill));
		}

		return { inject, apply, _mountTargetFrom: mountTargetFrom, _mountTargetFor: mountTargetFor };
	},
});
