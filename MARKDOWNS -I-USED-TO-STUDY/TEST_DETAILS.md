# Detailed Test Cases Reference (`alerts.test.js`)

This document explains every single one of the **16 automated tests** in [alerts.test.js](./alerts.test.js), including the **exact inputs** (CSV telemetry and JSON rules), the **exact expected output**, and **what it verifies**.

Run all 16 tests with:
```bash
node --test
```

---

## Test 1 — `sla_breach` fires once on `consecutive_days` and does not re-fire while still in breach
- **What it tests:** Basic `sla_breach` streak counting and *"not already in breach the prior day"* suppression.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/payments,180,0.004
  2026-09-02,/v1/payments,310,0.006
  2026-09-03,/v1/payments,325,0.008
  2026-09-04,/v1/payments,340,0.009
  ```
- **Rules Input:**
  ```json
  [{ "id": "1", "endpoint": "/v1/payments", "type": "sla_breach", "max_ms": 300, "consecutive_days": 2, "cooldown_days": 3 }]
  ```
- **Expected Output:**
  ```text
  2026-09-03 1 /v1/payments sla_breach > 300ms (2d)
  ```
  *(Does not fire on `09-04` because `/v1/payments` was already in breach on `09-03`.)*

---

## Test 2 — `pct_spike` respects `min_baseline_ms` and excludes today from baseline mean
- **What it tests:** A massive percentage jump on an ultra-fast endpoint does not fire when the trailing mean is below `min_baseline_ms`.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/fast,10,0.001
  2026-09-02,/v1/fast,10,0.001
  2026-09-03,/v1/fast,10,0.001
  2026-09-04,/v1/fast,50,0.001
  ```
- **Rules Input:**
  ```json
  [{ "id": "2", "endpoint": "/v1/fast", "type": "pct_spike", "window_days": 3, "increase_pct": 25, "min_baseline_ms": 200 }]
  ```
- **Expected Output:** `[]` (no alerts; `+400%` spike is ignored because baseline mean `10ms < 200ms`).

---

## Test 3 — `error_budget_burn` fires only on the first day rolling mean crosses above limit
- **What it tests:** Edge-triggered behavior for `error_budget_burn` (inclusive of today).
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/payments,100,0.010
  2026-09-02,/v1/payments,100,0.010
  2026-09-03,/v1/payments,100,0.030
  2026-09-04,/v1/payments,100,0.030
  ```
- **Rules Input:**
  ```json
  [{ "id": "3", "endpoint": "/v1/payments", "type": "error_budget_burn", "window_days": 3, "max_avg_error_rate": 0.015 }]
  ```
- **Expected Output:**
  ```text
  2026-09-03 3 /v1/payments error_budget_burn > 0.015 (3d)
  ```
  *(On `09-03` 3d mean = `0.0167 > 0.015`; on `09-04` 3d mean = `0.0233 > 0.015` so it stays silent.)*

---

## Test 4 — `p95_volatility` fires only on the first day range exceeds `max_range_ms`
- **What it tests:** Edge-triggered behavior for `p95_volatility` (`max - min`, inclusive of today).
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/orders,200,0.01
  2026-09-02,/v1/orders,210,0.01
  2026-09-03,/v1/orders,350,0.01
  2026-09-04,/v1/orders,200,0.01
  ```
- **Rules Input:**
  ```json
  [{ "id": "4", "endpoint": "/v1/orders", "type": "p95_volatility", "window_days": 3, "max_range_ms": 120 }]
  ```
- **Expected Output:**
  ```text
  2026-09-03 4 /v1/orders p95_volatility > 120ms (3d)
  ```
  *(On `09-03` range = `350 - 200 = 150 > 120`; on `09-04` range is still `150`, so it does not re-fire.)*

---

## Test 5 — Empty CSV file or header-only CSV produces no alerts
- **What it tests:** Graceful handling of empty telemetry files.
- **CSV Inputs:**
  1. `""` (empty string)
  2. `"date,endpoint,p95_ms,error_rate\n"` (header only)
- **Rules Input:** `sla_breach` rule on `/v1/payments`.
- **Expected Output:** `[]` (no alerts, no crash).

---

## Test 6 — Duplicate dates for the same endpoint throw an error
- **What it tests:** Rejecting duplicate `(endpoint, date)` rows instead of silently double-counting them.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/payments,180,0.004
  2026-09-01,/v1/payments,200,0.005
  ```
- **Expected Output:** Throws `Error` matching `/Duplicate telemetry entry/`.

---

## Test 7 — Dates supplied in random order produce identical sorted alerts
- **What it tests:** Chronological sorting per endpoint when CSV rows are out of order.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-03,/v1/payments,325,0.008
  2026-09-01,/v1/payments,180,0.004
  2026-09-02,/v1/payments,310,0.006
  ```
- **Rules Input:** `sla_breach` (`max_ms: 300`, `consecutive_days: 2`, `cooldown_days: 3`).
- **Expected Output:**
  ```text
  2026-09-03 1 /v1/payments sla_breach > 300ms (2d)
  ```

---

## Test 8 — Missing days in telemetry break consecutive streaks and full windows
- **What it tests:** Calendar-day gap detection (`2026-09-02` is missing).
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/payments,310,0.050
  2026-09-03,/v1/payments,320,0.050
  2026-09-04,/v1/payments,330,0.050
  ```
- **Rules Input:**
  - Rule `1`: `sla_breach` (`max_ms: 300`, `consecutive_days: 2`, `cooldown_days: 1`)
  - Rule `2`: `error_budget_burn` (`window_days: 3`, `max_avg_error_rate: 0.015`)
- **Expected Output:**
  ```text
  2026-09-04 1 /v1/payments sla_breach > 300ms (2d)
  ```
  *(`09-01` + `09-03` is not consecutive due to missing `09-02`, so `sla_breach` fires on `09-04`; `error_budget_burn` never has 3 consecutive calendar days, so it never fires.)*

---

## Test 9 — Insufficient historical data for a rolling window produces no alerts
- **What it tests:** *"All windowed rules require a full window of days before they are defined."*
- **CSV Input:** 3 days (`09-01` to `09-03`) for `/v1/orders` with `p95_ms` `200, 400, 600` and `error_rate` `0.05`.
- **Rules Input:** `pct_spike` (`window_days: 5`), `error_budget_burn` (`window_days: 4`), `p95_volatility` (`window_days: 4`).
- **Expected Output:** `[]` (no alerts fired).

---

## Test 10 — Exact threshold boundaries (`>` vs `>=`) including floating-point precision
- **What it tests:** Strict `>` vs inclusive `>=` comparisons and `1e-12` IEEE 754 float tolerance.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/api,200,0.015
  2026-09-02,/v1/api,200,0.015
  2026-09-03,/v1/api,200,0.015
  2026-09-04,/v1/api,250,0.015
  ```
- **Rules Input:**
  - Rule `1`: `sla_breach` (`max_ms: 250`, `consecutive_days: 1`) → `250 > 250` is **false**
  - Rule `2`: `pct_spike` (`window_days: 3`, `increase_pct: 25`, `min_baseline_ms: 200`) → `250 >= 250` and `200 >= 200` is **true**
  - Rule `3`: `error_budget_burn` (`window_days: 4`, `max_avg_error_rate: 0.015`) → `0.015 > 0.015` is **false**
  - Rule `4`: `p95_volatility` (`window_days: 4`, `max_range_ms: 50`) → `50 > 50` is **false**
- **Expected Output:**
  ```text
  2026-09-04 2 /v1/api pct_spike >= 25% (3d)
  ```

---

## Test 11 — Multiple rules firing on the same day are ordered by `date` then rule `id`
- **What it tests:** Natural numeric tie-breaking (`"2"` before `"10"`).
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/orders,200,0.05
  2026-09-02,/v1/orders,400,0.05
  ```
- **Rules Input:** Rule `"10"` (`p95_volatility`) listed *before* Rule `"2"` (`error_budget_burn`).
- **Expected Output:**
  ```text
  2026-09-02 2 /v1/orders error_budget_burn > 0.01 (2d)
  2026-09-02 10 /v1/orders p95_volatility > 100ms (2d)
  ```

---

## Test 12 — Cooldown overlapping with an ongoing breach suppresses re-firing until a fresh breach
- **What it tests:** Interaction between `cooldown_days: 3` and *"not already in breach the prior day"*.
- **CSV Input:**
  ```csv
  date,endpoint,p95_ms,error_rate
  2026-09-01,/v1/payments,310,0.01
  2026-09-02,/v1/payments,200,0.01
  2026-09-03,/v1/payments,310,0.01
  2026-09-04,/v1/payments,310,0.01
  2026-09-05,/v1/payments,200,0.01
  2026-09-06,/v1/payments,310,0.01
  ```
- **Rules Input:** `sla_breach` (`max_ms: 300`, `consecutive_days: 1`, `cooldown_days: 3`).
- **Expected Output:**
  ```text
  2026-09-01 1 /v1/payments sla_breach > 300ms (1d)
  2026-09-06 1 /v1/payments sla_breach > 300ms (1d)
  ```
  *(Suppressed on `09-03` because only 2d elapsed; suppressed on `09-04` because already in breach on `09-03`; fires on `09-06` after `09-05` recovery.)*

---

## Test 13 — An endpoint in rules with no historical records is safely ignored
- **What it tests:** Rules referencing an endpoint absent from the CSV do not crash.
- **CSV Input:** Single row for `/v1/payments`.
- **Rules Input:** `sla_breach` targeting `/v1/nonexistent`.
- **Expected Output:** `[]` (no alerts, no error).

---

## Test 14 — Invalid JSON configuration causes CLI to exit non-zero with an error
- **What it tests:** Running `node alerts.js <csv> <bad_rules.json>` as a child process.
- **Inputs:** Valid 1-row CSV + malformed JSON file containing `{ not valid json `.
- **Expected Output:** Process exits with `status !== 0` and prints `Error: ...` to `stderr`.

---

## Test 15 — Handles Windows `CRLF` line endings and rejects invalid calendar dates
- **What it tests:**
  1. CSV with `\r\n` line endings and trailing blank lines (`2026-09-01,/v1/a,310,0.01\r\n\r\n`).
  2. CSV containing impossible date `2026-02-30`.
- **Expected Output:**
  1. Fires `2026-09-01 1 /v1/a sla_breach > 300ms (1d)`.
  2. Throws `Error` matching `/Invalid calendar date/`.

---

## Test 16 — CLI end-to-end run on `sample_telemetry.csv` and `sample_rules.json`
- **What it tests:** Spawns `node alerts.js sample_telemetry.csv sample_rules.json` and checks `stdout`.
- **Inputs:** [sample_telemetry.csv](./sample_telemetry.csv) and [sample_rules.json](./sample_rules.json).
- **Expected Output:**
  ```text
  2026-09-03 1 /v1/payments sla_breach > 300ms (2d)
  2026-09-06 2 /v1/orders pct_spike >= 25% (5d)
  2026-09-07 3 /v1/payments error_budget_burn > 0.015 (7d)
  2026-09-09 4 /v1/orders p95_volatility > 120ms (4d)
  ```
