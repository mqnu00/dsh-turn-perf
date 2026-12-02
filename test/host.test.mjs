import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';
import { TURN_PERF_KEY, turnPerfProjectionDefinition } from '../lib/fold.js';

test('host registers turnPerf only where the projection registry exists', () => {
	const registered = [];
	const projectionCtx = {
		sessionProjections: {
			register: (definition) => {
				registered.push(definition);
				return () => {};
			},
		},
	};
	const injected = [];
	const ctx = {
		inject: (services, callback) => {
			injected.push(services);
			callback(projectionCtx);
			return () => {};
		},
	};
	apply(ctx);
	assert.deepEqual(injected, [['sessionProjections']]);
	assert.equal(registered.length, 1);
	assert.equal(registered[0], turnPerfProjectionDefinition);
	assert.equal(registered[0].key, TURN_PERF_KEY);
});
