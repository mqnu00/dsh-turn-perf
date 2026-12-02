/**
 * Client half of dsh-turn-perf — a per-turn performance pill in the Web GUI.
 *
 * Hand-written browser module (no build step): registers one entry into the
 * `conversation.chat.turnTail` list slot, i.e. the footer of each completed
 * Turn. Values come from the `turnPerf` session projection via the standard
 * `useProjection` seat; no Harness Client package is imported, and all colors
 * and fonts come from theme tokens.
 */
window.__ModuleLoader__.load({
	id: 'dsh-turn-perf',
	factory(require) {
		const React = require('react');
		const h = React.createElement;
		const NS = 'turnPerf';

		const zh = {
			label: '本轮性能',
			ttft: '首字 {value}',
			speed: '{tps} tok/s',
			tokens: '{count} tok',
			steps: '{count} 步',
		};
		const en = {
			label: 'Turn performance',
			ttft: 'TTFT {value}',
			speed: '{tps} tok/s',
			tokens: '{count} tok',
			steps: '{count} steps',
		};

		/** Compact duration for a pill; full precision goes into the tooltip. */
		function formatDuration(ms) {
			if (!Number.isFinite(ms) || ms <= 0) return '0ms';
			return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
		}

		/** Compact token count, matching the core stats bar's style. */
		function formatCount(value) {
			if (!Number.isFinite(value)) return '0';
			if (value < 1000) return String(Math.round(value));
			return `${(value / 1000).toFixed(1)}k`;
		}

		/** Compact throughput; one decimal is enough below 100 tok/s. */
		function formatTps(value) {
			if (!Number.isFinite(value)) return '0';
			return value >= 100 ? String(Math.round(value)) : value.toFixed(1);
		}

		const pillStyle = {
			display: 'inline-flex',
			alignItems: 'center',
			gap: '6px',
			maxWidth: '100%',
			padding: '1px 8px',
			border: 'none',
			borderRadius: '999px',
			background: 'transparent',
			color: 'var(--dsw-alias-label-tertiary, inherit)',
			font: 'var(--dsw-font-xxs-12, 12px)',
			fontVariantNumeric: 'tabular-nums',
			lineHeight: '20px',
			whiteSpace: 'nowrap',
		};
		const labelStyle = { opacity: '.65' };

		/**
		 * The turnTail slot owner supplies a `TurnLocation` object, whose `.turn`
		 * is the numeric turn id. Accept a bare number too so the pill keeps
		 * working if core ever flattens that prop.
		 */
		function turnIdOf(turn) {
			if (typeof turn === 'number') return turn;
			if (turn !== null && typeof turn === 'object' && typeof turn.turn === 'number') return turn.turn;
			return undefined;
		}

		/** One turn's performance entry. `turn` is supplied by the slot owner. */
		function TurnPerfPill({ turn, useProjection, t }) {
			if (typeof useProjection !== 'function') return null;
			const turnId = turnIdOf(turn);
			if (turnId === undefined) return null;
			const tr = typeof t === 'function' ? t : (key) => key;
			const projection = useProjection('turnPerf');
			const rows = projection?.turns;
			if (!Array.isArray(rows)) return null;
			const row = rows.find((entry) => entry?.turn === turnId);
			if (row === undefined) return null;

			const avgTtft = row.ttftSteps > 0 ? row.ttftMs / row.ttftSteps : null;
			const tps = typeof row.tps === 'number' && row.tps > 0 ? row.tps : null;
			if (avgTtft === null && tps === null) return null;

			const tooltip = [
				tr('label'),
				tr('steps', { count: row.steps }),
				tr('ttft', { value: formatDuration(avgTtft ?? 0) }),
				tr('tokens', { count: formatCount(row.decodeTokens) }),
				`model ${formatDuration(row.llmMs)}`,
				`tool ${formatDuration(row.toolMs)}`,
			].join(' · ');

			return h('span', {
				'data-turn-perf': turnId,
				title: tooltip,
				style: pillStyle,
			},
			h('span', { style: labelStyle }, tr('label')),
			avgTtft !== null && h('span', null, tr('ttft', { value: formatDuration(avgTtft) })),
			tps !== null && h('span', null, tr('speed', { tps: formatTps(tps) })),
			row.decodeTokens > 0 && h('span', null, tr('tokens', { count: formatCount(row.decodeTokens) })));
		}

		const inject = ['slots', 'locale'];

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-perf: dictionaries');
			ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
				name: 'conversation.chat.turnTail',
				id: 'dsh-turn-perf',
				order: 6,
				locale: NS,
			}, TurnPerfPill));
		}

		return { inject, apply };
	},
});
