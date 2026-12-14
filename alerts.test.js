'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseTelemetry, evaluateRules, formatAlert } = require('./evaluator');

// Helper to run parser + evaluator in one call
function runEval(csvText, rules) {
  const telemetry = parseTelemetry(csvText);
  return evaluateRules(telemetry, rules).map(formatAlert);
}

// ---------------------------------------------------------------------------
// Core Rule Behaviour
// ---------------------------------------------------------------------------

test('sla_breach fires once on consecutive_days and does not re-fire while still in breach', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,180,0.004',
    '2026-09-02,/v1/payments,310,0.006',
    '2026-09-03,/v1/payments,325,0.008',
    '2026-09-04,/v1/payments,340,0.009',
  ].join('\n');

  const rules = [
    {
      id: '1',
      endpoint: '/v1/payments',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 2,
      cooldown_days: 3,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-03 1 /v1/payments sla_breach > 300ms (2d)',
  ]);
});

test('pct_spike respects min_baseline_ms and excludes today from baseline mean', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/fast,10,0.001',
    '2026-09-02,/v1/fast,10,0.001',
    '2026-09-03,/v1/fast,10,0.001',
    '2026-09-04,/v1/fast,50,0.001', // +400% spike, but baseline 10 < min_baseline_ms 200
  ].join('\n');

  const rules = [
    {
      id: '2',
      endpoint: '/v1/fast',
      type: 'pct_spike',
      window_days: 3,
      increase_pct: 25,
      min_baseline_ms: 200,
    },
  ];

  assert.deepEqual(runEval(csv, rules), []);
});

test('error_budget_burn fires only on the first day rolling mean crosses above limit', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,100,0.010',
    '2026-09-02,/v1/payments,100,0.010',
    '2026-09-03,/v1/payments,100,0.030', // 3d avg = 0.0166 > 0.015 -> fires
    '2026-09-04,/v1/payments,100,0.030', // 3d avg = 0.0233 > 0.015 -> still above, no re-fire
  ].join('\n');

  const rules = [
    {
      id: '3',
      endpoint: '/v1/payments',
      type: 'error_budget_burn',
      window_days: 3,
      max_avg_error_rate: 0.015,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-03 3 /v1/payments error_budget_burn > 0.015 (3d)',
  ]);
});

test('p95_volatility fires only on the first day range exceeds max_range_ms', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/orders,200,0.01',
    '2026-09-02,/v1/orders,210,0.01',
    '2026-09-03,/v1/orders,350,0.01', // range = 350 - 200 = 150 > 120 -> fires
    '2026-09-04,/v1/orders,200,0.01', // range = 350 - 200 = 150 > 120 -> still > 120, no re-fire
  ].join('\n');

  const rules = [
    {
      id: '4',
      endpoint: '/v1/orders',
      type: 'p95_volatility',
      window_days: 3,
      max_range_ms: 120,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-03 4 /v1/orders p95_volatility > 120ms (3d)',
  ]);
});

// ---------------------------------------------------------------------------
// Edge Cases (Real-World Data & Boundary Conditions)
// ---------------------------------------------------------------------------

test('1. Empty CSV file or header-only CSV produces no alerts', () => {
  const rules = [
    {
      id: '1',
      endpoint: '/v1/payments',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 2,
      cooldown_days: 3,
    },
  ];

  assert.deepEqual(runEval('', rules), []);
  assert.deepEqual(runEval('date,endpoint,p95_ms,error_rate\n', rules), []);
});

test('2. Duplicate dates for the same endpoint throw an error', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,180,0.004',
    '2026-09-01,/v1/payments,200,0.005',
  ].join('\n');

  assert.throws(() => parseTelemetry(csv), /Duplicate telemetry entry/);
});

test('3. Dates supplied in random order produce identical sorted alerts', () => {
  const csvShuffled = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-03,/v1/payments,325,0.008',
    '2026-09-01,/v1/payments,180,0.004',
    '2026-09-02,/v1/payments,310,0.006',
  ].join('\n');

  const rules = [
    {
      id: '1',
      endpoint: '/v1/payments',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 2,
      cooldown_days: 3,
    },
  ];

  assert.deepEqual(runEval(csvShuffled, rules), [
    '2026-09-03 1 /v1/payments sla_breach > 300ms (2d)',
  ]);
});

test('4. Missing days in telemetry break consecutive streaks and full windows', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,310,0.050',
    // 2026-09-02 is missing!
    '2026-09-03,/v1/payments,320,0.050',
    '2026-09-04,/v1/payments,330,0.050',
  ].join('\n');

  const rules = [
    {
      id: '1',
      endpoint: '/v1/payments',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 2,
      cooldown_days: 1,
    },
    {
      id: '2',
      endpoint: '/v1/payments',
      type: 'error_budget_burn',
      window_days: 3,
      max_avg_error_rate: 0.015,
    },
  ];

  // sla_breach fires on 09-04 (09-03 + 09-04), NOT 09-03 (gap after 09-01).
  // error_budget_burn never has 3 consecutive calendar days, so it does NOT fire.
  assert.deepEqual(runEval(csv, rules), [
    '2026-09-04 1 /v1/payments sla_breach > 300ms (2d)',
  ]);
});

test('5. Insufficient historical data for a rolling window produces no alerts', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/orders,200,0.05',
    '2026-09-02,/v1/orders,400,0.05',
    '2026-09-03,/v1/orders,600,0.05',
  ].join('\n');

  const rules = [
    {
      id: '2',
      endpoint: '/v1/orders',
      type: 'pct_spike',
      window_days: 5,
      increase_pct: 25,
      min_baseline_ms: 100,
    },
    {
      id: '3',
      endpoint: '/v1/orders',
      type: 'error_budget_burn',
      window_days: 4,
      max_avg_error_rate: 0.01,
    },
    {
      id: '4',
      endpoint: '/v1/orders',
      type: 'p95_volatility',
      window_days: 4,
      max_range_ms: 50,
    },
  ];

  assert.deepEqual(runEval(csv, rules), []);
});

test('6. Exact threshold boundaries (> vs >=) including floating-point precision', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/api,200,0.015',
    '2026-09-02,/v1/api,200,0.015',
    '2026-09-03,/v1/api,200,0.015',
    '2026-09-04,/v1/api,250,0.015', // +25% exact (>= fires); 250 <= 250 (> no); range 50 <= 50 (> no); avg 0.015 <= 0.015 (> no)
  ].join('\n');

  const rules = [
    {
      id: '1',
      endpoint: '/v1/api',
      type: 'sla_breach',
      max_ms: 250,
      consecutive_days: 1,
      cooldown_days: 1,
    },
    {
      id: '2',
      endpoint: '/v1/api',
      type: 'pct_spike',
      window_days: 3,
      increase_pct: 25,
      min_baseline_ms: 200, // exact match >= 200
    },
    {
      id: '3',
      endpoint: '/v1/api',
      type: 'error_budget_burn',
      window_days: 4,
      max_avg_error_rate: 0.015,
    },
    {
      id: '4',
      endpoint: '/v1/api',
      type: 'p95_volatility',
      window_days: 4,
      max_range_ms: 50,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-04 2 /v1/api pct_spike >= 25% (3d)',
  ]);
});

test('7. Multiple rules firing on the same day are ordered by date then rule id', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/orders,200,0.05',
    '2026-09-02,/v1/orders,400,0.05',
  ].join('\n');

  const rules = [
    {
      id: '10',
      endpoint: '/v1/orders',
      type: 'p95_volatility',
      window_days: 2,
      max_range_ms: 100,
    },
    {
      id: '2',
      endpoint: '/v1/orders',
      type: 'error_budget_burn',
      window_days: 2,
      max_avg_error_rate: 0.01,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-02 2 /v1/orders error_budget_burn > 0.01 (2d)',
    '2026-09-02 10 /v1/orders p95_volatility > 100ms (2d)',
  ]);
});

test('8. Cooldown overlapping with an ongoing breach suppresses re-firing until a fresh breach', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,310,0.01', // fires (lastFired = 09-01)
    '2026-09-02,/v1/payments,200,0.01', // recovers
    '2026-09-03,/v1/payments,310,0.01', // new breach, but daysSince=2 < cooldown 3 -> suppressed
    '2026-09-04,/v1/payments,310,0.01', // daysSince=3 >= 3, BUT already in breach on 09-03 -> no fire
    '2026-09-05,/v1/payments,200,0.01', // recovers
    '2026-09-06,/v1/payments,310,0.01', // fresh breach & daysSince=5 >= 3 -> fires!
  ].join('\n');

  const rules = [
    {
      id: '1',
      endpoint: '/v1/payments',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 1,
      cooldown_days: 3,
    },
  ];

  assert.deepEqual(runEval(csv, rules), [
    '2026-09-01 1 /v1/payments sla_breach > 300ms (1d)',
    '2026-09-06 1 /v1/payments sla_breach > 300ms (1d)',
  ]);
});

test('9. An endpoint in rules with no historical records is safely ignored', () => {
  const csv = [
    'date,endpoint,p95_ms,error_rate',
    '2026-09-01,/v1/payments,180,0.004',
  ].join('\n');

  const rules = [
    {
      id: '9',
      endpoint: '/v1/nonexistent',
      type: 'sla_breach',
      max_ms: 100,
      consecutive_days: 1,
      cooldown_days: 1,
    },
  ];

  assert.deepEqual(runEval(csv, rules), []);
});

test('10. Invalid JSON configuration causes CLI to exit non-zero with an error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-test-'));
  const csvPath = path.join(tmpDir, 'telemetry.csv');
  const badRulesPath = path.join(tmpDir, 'bad_rules.json');

  fs.writeFileSync(csvPath, 'date,endpoint,p95_ms,error_rate\n2026-09-01,/v1/a,100,0.01\n');
  fs.writeFileSync(badRulesPath, '{ not valid json ');

  try {
    assert.throws(
      () => execFileSync('node', ['alerts.js', csvPath, badRulesPath], { encoding: 'utf8' }),
      (err) => err.status !== 0 && /Error:/.test(err.stderr)
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Handles Windows CRLF line endings and rejects invalid calendar dates', () => {
  const crlfCsv =
    'date,endpoint,p95_ms,error_rate\r\n2026-09-01,/v1/a,310,0.01\r\n\r\n';
  const rules = [
    {
      id: '1',
      endpoint: '/v1/a',
      type: 'sla_breach',
      max_ms: 300,
      consecutive_days: 1,
      cooldown_days: 1,
    },
  ];
  assert.deepEqual(runEval(crlfCsv, rules), [
    '2026-09-01 1 /v1/a sla_breach > 300ms (1d)',
  ]);

  const badDateCsv = 'date,endpoint,p95_ms,error_rate\n2026-02-30,/v1/a,100,0.01\n';
  assert.throws(() => parseTelemetry(badDateCsv), /Invalid calendar date/);
});

test('CLI end-to-end run on sample_telemetry.csv and sample_rules.json', () => {
  const stdout = execFileSync(
    'node',
    ['alerts.js', 'sample_telemetry.csv', 'sample_rules.json'],
    { encoding: 'utf8' }
  );
  const lines = stdout.trim().split(/\r?\n/);
  assert.deepEqual(lines, [
    '2026-09-03 1 /v1/payments sla_breach > 300ms (2d)',
    '2026-09-06 2 /v1/orders pct_spike >= 25% (5d)',
    '2026-09-07 3 /v1/payments error_budget_burn > 0.015 (7d)',
    '2026-09-09 4 /v1/orders p95_volatility > 120ms (4d)',
  ]);
});
