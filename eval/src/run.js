// `npm run eval`: regenerates every evaluation result and figure from the scenario
// definitions and fixed seeds (FR68, NFR35). Output goes to eval/results/.

import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runScenario, MODES } from './runner.js';
import { handWritten, generateScenario } from './scenarios.js';
import { lineChart } from './chart.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'results');
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);

const pct = (v) => `${(v * 100).toFixed(0)}%`;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function toCsv(rows) {
  const cols = Object.keys(rows[0]);
  const cell = (v) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}

function aggregate(runs) {
  return {
    runs: runs.length,
    convergedRate: mean(runs.map((r) => (r.converged ? 1 : 0))),
    correctRate: mean(runs.map((r) => (r.correct ? 1 : 0))),
    meanDataLossRate: mean(runs.map((r) => r.dataLossRate)),
    meanSalesLost: mean(runs.map((r) => r.salesLost)),
    meanStockAbsError: mean(runs.map((r) => r.stockAbsError)),
    duplicateApplications: runs.reduce((a, r) => a + r.duplicateApplications, 0),
    meanBytesPerSync: mean(runs.map((r) => r.bytesTransferred / Math.max(1, r.syncs))),
    meanRawBytesPerSync: mean(runs.map((r) => r.rawBytesTransferred / Math.max(1, r.syncs))),
  };
}

/** Sweep one parameter; every point runs all seeds under both modes on identical scenarios. */
async function sweep(name, param, values, make) {
  const rows = [];
  const raw = [];
  for (const value of values) {
    for (const mode of MODES) {
      const runs = [];
      for (const seed of SEEDS) {
        const r = await runScenario(make(value, seed), mode);
        runs.push(r);
        raw.push({ experiment: name, [param]: value, seed, ...r });
      }
      rows.push({ experiment: name, [param]: value, mode, ...aggregate(runs) });
    }
  }
  return { rows, raw };
}

function seriesOf(rows, param, values, metric) {
  return Object.fromEntries(MODES.map((m) => [m, values.map((v) => rows.find((r) => r[param] === v && r.mode === m)[metric])]));
}

async function main() {
  await mkdir(path.join(OUT, 'charts'), { recursive: true });
  const started = Date.now();

  // 1. Hand-written scenarios from the SRS.
  const hand = [];
  for (const s of handWritten) for (const mode of MODES) hand.push({ description: s.description, ...(await runScenario(s, mode)) });
  await writeFile(path.join(OUT, 'handwritten.csv'), toCsv(hand));

  // 2. E1 — number of devices.
  const deviceValues = [2, 3, 4, 6, 8];
  const e1 = await sweep('E1-devices', 'devices', deviceValues, (devices, seed) =>
    generateScenario({ seed, devices, actions: 40 * devices, syncProbability: 0.1 }),
  );

  // 3. E2 — how often devices synchronize.
  const syncValues = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8];
  const e2 = await sweep('E2-sync-frequency', 'syncProbability', syncValues, (p, seed) =>
    generateScenario({ seed, devices: 3, actions: 150, syncProbability: p }),
  );

  // 4. E3 — device clock skew (affects LWW only; CRDT never reads wall clocks, FR33).
  const skewValues = [0, 10_000, 60_000, 600_000, 3_600_000];
  const e3 = await sweep('E3-clock-skew', 'maxSkewMs', skewValues, (skew, seed) =>
    generateScenario({ seed, devices: 3, actions: 150, syncProbability: 0.1, maxSkewMs: skew }),
  );

  // 5. E4 — data per synchronization as the shop's history grows (NFR04).
  const sizeValues = [50, 100, 200, 400, 800];
  const e4 = await sweep('E4-history-size', 'actions', sizeValues, (actions, seed) =>
    generateScenario({ seed, devices: 3, actions, syncProbability: 0.1 }),
  );

  const summaryRows = [...e1.rows, ...e2.rows, ...e3.rows, ...e4.rows];
  await writeFile(path.join(OUT, 'summary.csv'), toCsv(summaryRows.map(({ experiment, mode, ...rest }) => ({ experiment, mode, ...rest }))));
  await writeFile(path.join(OUT, 'runs.csv'), toCsv([...e1.raw, ...e2.raw, ...e3.raw, ...e4.raw].map(({ scenario: _s, ...r }) => ({
    experiment: r.experiment,
    devices: r.devices,
    syncProbability: r.syncProbability ?? '',
    maxSkewMs: r.maxSkewMs ?? '',
    actions: r.actions ?? '',
    seed: r.seed,
    mode: r.mode,
    opsCreated: r.opsCreated,
    converged: r.converged,
    correct: r.correct,
    salesCreated: r.salesCreated,
    salesLost: r.salesLost,
    dataLossRate: r.dataLossRate,
    productsWithWrongStock: r.productsWithWrongStock,
    stockAbsError: r.stockAbsError,
    duplicateApplications: r.duplicateApplications,
    syncs: r.syncs,
    bytesTransferred: r.bytesTransferred,
    rawBytesTransferred: r.rawBytesTransferred,
  }))));

  const charts = [
    ['e1-data-loss-vs-devices.svg', lineChart({
      title: 'Sales lost after merging vs number of devices',
      xLabel: 'Devices recording sales', yLabel: 'Mean share of sales lost',
      x: deviceValues, series: seriesOf(e1.rows, 'devices', deviceValues, 'meanDataLossRate'), format: pct, yMax: 1,
    })],
    ['e1-correct-vs-devices.svg', lineChart({
      title: 'Runs with a fully correct ledger vs number of devices',
      xLabel: 'Devices recording sales', yLabel: 'Share of runs correct',
      x: deviceValues, series: seriesOf(e1.rows, 'devices', deviceValues, 'correctRate'), format: pct, yMax: 1,
    })],
    ['e2-data-loss-vs-sync-frequency.svg', lineChart({
      title: 'Sales lost vs how often devices synchronize',
      xLabel: 'Probability of syncing after each action', yLabel: 'Mean share of sales lost',
      x: syncValues, series: seriesOf(e2.rows, 'syncProbability', syncValues, 'meanDataLossRate'), format: pct, yMax: 1,
    })],
    ['e3-stock-error-vs-clock-skew.svg', lineChart({
      title: 'Stock error vs device clock skew',
      xLabel: 'Maximum clock skew', yLabel: 'Mean total stock error (units)',
      x: ['0', '10 s', '1 min', '10 min', '1 h'], series: seriesOf(e3.rows, 'maxSkewMs', skewValues, 'meanStockAbsError'),
      format: (v) => v.toFixed(0),
    })],
    ['e4-bytes-per-sync-vs-history.svg', lineChart({
      title: 'Data per synchronization as history grows',
      xLabel: 'Actions recorded in the shop', yLabel: 'Mean payload bytes per sync',
      x: sizeValues, series: seriesOf(e4.rows, 'actions', sizeValues, 'meanBytesPerSync'),
      format: (v) => (v >= 1000 ? `${(v / 1000).toFixed(0)} KB` : `${v.toFixed(0)} B`),
    })],
  ];
  for (const [file, svg] of charts) await writeFile(path.join(OUT, 'charts', file), svg);

  // Human-readable summary.
  const line = (r, key) => `| ${r[key]} | ${r.mode} | ${pct(r.correctRate)} | ${pct(r.convergedRate)} | ${pct(r.meanDataLossRate)} | ${r.meanStockAbsError.toFixed(1)} | ${r.duplicateApplications} | ${Math.round(r.meanBytesPerSync)} | ${Math.round(r.meanRawBytesPerSync)} |`;
  const table = (title, rows, key) => [
    `### ${title}`, '',
    `| ${key} | mode | correct | converged | sales lost | stock error | duplicates | bytes/sync | bytes/sync (plain JSON) |`,
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => line(r, key)), '',
  ].join('\n');
  const md = [
    '# KhataSync evaluation results', '',
    `Generated by \`npm run eval\` — ${SEEDS.length} seeds per point; every mode runs on identical scenarios. Modes: crdt = KhataSync; lww = FR61 baseline (sales list is one record); lww-doc = stronger baseline (each sale is its own record). LWW modes use delta sync (only changed records travel).`, '',
    '## Hand-written scenarios', '',
    '| scenario | mode | correct | converged | sales lost | stock error | duplicates |',
    '|---|---|---|---|---|---|---|',
    ...hand.map((r) => `| ${r.scenario} | ${r.mode} | ${r.correct} | ${r.converged} | ${r.salesLost}/${r.salesCreated} | ${r.stockAbsError} | ${r.duplicateApplications} |`),
    '',
    table('E1 — number of devices', e1.rows, 'devices'),
    table('E2 — sync frequency', e2.rows, 'syncProbability'),
    table('E3 — clock skew (ms)', e3.rows, 'maxSkewMs'),
    table('E4 — history size (actions)', e4.rows, 'actions'),
  ].join('\n');
  await writeFile(path.join(OUT, 'summary.md'), md);

  const total = summaryRows.reduce((a, r) => a + r.runs, 0) + hand.length;
  console.log(`Ran ${total} scenario executions in ${((Date.now() - started) / 1000).toFixed(1)} s. Results in eval/results/.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
