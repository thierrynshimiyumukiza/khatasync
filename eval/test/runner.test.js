import { describe, it, expect } from 'vitest';
import { runScenario, compareModes } from '../src/runner.js';
import { handWritten, generateScenario } from '../src/scenarios.js';

const byName = Object.fromEntries(handWritten.map((s) => [s.name, s]));

describe('evaluation harness (FR63-FR67)', () => {
  it('Problem Statement: CRDT keeps both sales, LWW loses one', async () => {
    const [crdt, lww] = await compareModes(byName['problem-statement']);
    expect(crdt).toMatchObject({ converged: true, correct: true, salesCreated: 2, salesLost: 0, duplicateApplications: 0 });
    expect(lww.salesLost).toBe(1);
    expect(lww.correct).toBe(false);
  });

  it('every hand-written scenario is correct under CRDT', async () => {
    for (const s of handWritten) {
      const r = await runScenario(s, 'crdt');
      expect(r, s.name).toMatchObject({ converged: true, correct: true, salesLost: 0, duplicateApplications: 0, rejectedActions: 0 });
    }
  });

  it('runs deterministically: same scenario, same result (FR64)', async () => {
    const s = generateScenario({ seed: 42, devices: 4, actions: 150, maxSkewMs: 600_000 });
    for (const mode of ['crdt', 'lww']) {
      expect(await runScenario(s, mode)).toEqual(await runScenario(s, mode));
    }
    expect(generateScenario({ seed: 42, devices: 4 })).toEqual(generateScenario({ seed: 42, devices: 4 }));
  });

  it('changing only the clock skew keeps the workload identical', () => {
    const strip = (s) => ({ ...s, clockSkewMs: null });
    const base = generateScenario({ seed: 7, maxSkewMs: 0 });
    expect(strip(generateScenario({ seed: 7, maxSkewMs: 3_600_000 }))).toEqual(strip(base));
  });

  it('random workloads: CRDT is always correct', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const s = generateScenario({ seed, devices: 2 + (seed % 5), actions: 100, syncProbability: 0.15, maxSkewMs: 300_000 });
      const r = await runScenario(s, 'crdt');
      expect(r, s.name).toMatchObject({ converged: true, correct: true, salesLost: 0, duplicateApplications: 0, rejectedActions: 0 });
    }
  });
});
