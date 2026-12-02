/**
 * Host half of dsh-turn-perf.
 *
 * Registers one `turnPerf` session projection unit wherever the projection
 * registry exists. The unit folds committed session events into per-turn
 * TTFT / decode / TPS totals; the Client half reads it through `useProjection`.
 *
 * The registration is deliberately optional: assemblies without
 * `sessionProjections` still boot, they simply have no per-turn values.
 */
import { turnPerfProjectionDefinition } from './lib/fold.js';

export function apply(ctx) {
	ctx.inject(['sessionProjections'], (projectionCtx) => {
		projectionCtx.sessionProjections.register(turnPerfProjectionDefinition);
	});
}
