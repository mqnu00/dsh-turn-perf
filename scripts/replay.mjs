/**
 * Replay one decompressed DSH session log through the per-turn fold.
 *
 * Usage: zstd -dc session.v4.jsonl.zstd > /tmp/session.jsonl
 *        node scripts/replay.mjs /tmp/session.jsonl
 */
import { readFileSync } from 'node:fs';
import { apply, initState, turnPerfProjectionDefinition } from '../lib/fold.js';

const path = process.argv[2];
if (!path) {
	console.error('usage: node scripts/replay.mjs <session.jsonl>');
	process.exit(1);
}

const events = readFileSync(path, 'utf8').split('\n').flatMap((line) => {
	if (line.trim() === '') return [];
	try {
		const event = JSON.parse(line);
		return typeof event.type === 'string' && typeof event.time === 'number' ? [event] : [];
	} catch {
		return [];
	}
});

const state = events.reduce(apply, initState());
const view = turnPerfProjectionDefinition.wire.view(state);
console.log(`events: ${events.length}, turns: ${view.turns.length}`);
for (const row of view.turns) {
	const ttftAvg = row.ttftSamples > 0 ? `${(row.ttftSampleMs / row.ttftSamples).toFixed(0)}ms/${row.ttftSamples}` : '-';
	const tpsAvg = row.speedSampleMs > 0 ? (row.speedSampleTokens / (row.speedSampleMs / 1000)).toFixed(1) : '-';
	const ttftRange = row.fastestTtft === null || row.slowestTtft === null
		? 'ttftRange=-'
		: `ttftRange=${row.fastestTtft.ms}ms@step${row.fastestTtft.step}..${row.slowestTtft.ms}ms@step${row.slowestTtft.step}`;
	const range = row.fastest === null || row.slowest === null
		? 'range=-'
		: `fastest=${row.fastest.tps.toFixed(1)}@step${row.fastest.step} slowest=${row.slowest.tps.toFixed(1)}@step${row.slowest.step}`;
	console.log(`turn ${row.turn}: steps=${row.steps} ttftAvg=${ttftAvg} (raw ${row.ttftSteps}) tpsAvg=${tpsAvg} (raw ${row.tps === null ? '-' : row.tps.toFixed(1)}) ${ttftRange} ${range}`);
}
