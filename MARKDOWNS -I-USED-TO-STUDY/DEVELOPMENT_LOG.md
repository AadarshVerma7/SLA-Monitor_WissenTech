# Development Log — API Latency SLA Monitor

This document walks through every step taken to build the **API Latency SLA Monitor** CLI tool, explaining **what** was built, **how** it works, and **why** each design choice was made.

---

## Step 1: Environment Check & Zero-Dependency Setup

- **What we did:** Verified the local Node.js version (`v22.18.0`) and created a minimal `pack  age.json` with `"test": "node --test"`.
- **Why:** Node 18+ includes a built-in test runner (`node:test`) and assertion library (`node:assert/strict`), and `fs` is built in. Keeping **zero external npm dependencies** means the evaluator can download/unzip the project and run `node alerts.js <telemetry.csv> <rules.json>` immediately without `npm install`.
- **Module style:** We used CommonJS (`require` / `module.exports`) so the files run cleanly in any Node environment without extra configuration.

---

## Step 2: Separating Parsing & Logic (`evaluator.js`) from the CLI (`alerts.js`)

- **What we did:** Split the project into two files:
  - `evaluator.js` — pure functions for date math, CSV parsing, rule evaluation, and alert formatting.
  - `alerts.js` — thin CLI wrapper that reads command-line arguments and files, calls `evaluator.js`, and prints to `stdout`.
- **Why:** Separating pure logic from file I/O makes unit testing effortless. Our tests can pass CSV strings and rule arrays directly into `parseTelemetry()` and `evaluateRules()` without needing temporary files on disk.

---

## Step 3: Safe Date Handling (`parseIsoDateUtc` & `daysBetween`)

- **What we did:** Implemented `parseIsoDateUtc(dateStr)` using `Date.UTC(year, month - 1, day)` and `daysBetween(dateA, dateB)` to compute exact calendar-day differences.
- **Why:**
  1. **Timezone safety:** `new Date("2026-09-01")` or local `new Date(y, m, d)` can shift by a day around Daylight Saving Time (DST) transitions. Using `Date.UTC` avoids DST bugs completely.
  2. **Validation:** Checking that `getUTCFullYear()`, `getUTCMonth()`, and `getUTCDate()` match the input catches invalid calendar dates like `2026-02-30`.
  3. **Missing-day detection:** Real telemetry CSVs can have missing days (gaps). Using `daysBetween` lets us verify whether days are truly consecutive instead of blindly assuming row `i - 1` is yesterday.

---

## Step 4: CSV Parsing & Normalization (`parseTelemetry`)

- **What we did:**
  1. Split on `/\r?\n/` so both Windows (`CRLF`) and Unix (`LF`) line endings work.
  2. Trim lines and skip blank lines (such as a trailing newline at the end of a file).
  3. Look up column indices by header name (`date`, `endpoint`, `p95_ms`, `error_rate`) rather than hardcoding positions.
  4. Validate every field: valid `YYYY-MM-DD` date, non-empty `endpoint`, non-negative `p95_ms`, and `0 <= error_rate <= 1`.
  5. Reject duplicate `(endpoint, date)` rows with a clear error.
  6. Group rows into a `Map<endpoint, Array<Record>>` and **sort each endpoint's records chronologically** by `date` (since the brief states dates may be out of order).

---

## Step 5: Implementing the 4 SLA Rule Evaluators

Each rule is evaluated **independently** on the sorted daily records for its target `endpoint`, so state (like streaks, cooldowns, or prior trigger status) never leaks between rules or endpoints.

### 5.1 `evalSlaBreach(records, rule)`
- **Requirement:** Fires when `p95_ms > max_ms` for `consecutive_days` (not already in breach the prior day) and at least `cooldown_days` have elapsed since this rule last fired.
- **How it works:**
  - Checks `daysBetween(prevDate, rec.date) === 1`. If there is a gap in dates, `streak` and `inBreach` reset to `0` and `false`.
  - If `rec.p95_ms > rule.max_ms`, increment `streak`.
  - `nowInBreach` becomes `true` once `streak >= rule.consecutive_days`.
  - Fires only if `nowInBreach && !inBreach && cooldownElapsed` (where `cooldownElapsed` checks `daysBetween(lastFiredDate, rec.date) >= rule.cooldown_days`).
  - Updates `inBreach = nowInBreach` so subsequent days in the same breach episode do **not** re-fire.
  - When `p95_ms <= rule.max_ms`, resets `streak = 0` and `inBreach = false`.

### 5.2 `evalPctSpike(records, rule)`
- **Requirement:** Fires on the first day `p95_ms` exceeds its trailing `window_days` mean (**excluding today**) by $\ge$ `increase_pct`%, only if that baseline mean $\ge$ `min_baseline_ms`.
- **How it works:**
  - Full-window check: `i >= w && daysBetween(records[i - w].date, records[i].date) === w`. Because dates are unique and sorted, a span of `w` calendar days between `i - w` and `i` guarantees `w` consecutive prior days (`i - w` through `i - 1`) with no gaps.
  - Computes `baselineMean` over `records[i - w ... i - 1]`.
  - Checks `baselineMean >= min_baseline_ms - EPSILON` and `today.p95_ms >= baselineMean * (1 + increase_pct / 100) - EPSILON`.
  - Uses a `wasTriggered` boolean so it fires **only on the first day** the condition transitions from `false` to `true`.

### 5.3 `evalErrorBudgetBurn(records, rule)`
- **Requirement:** Fires on the first day the trailing `window_days` mean of `error_rate` (**inclusive of today**) crosses above `max_avg_error_rate`.
- **How it works:**
  - Full-window check: `i >= w - 1 && daysBetween(records[i - w + 1].date, records[i].date) === w - 1`.
  - Computes `avgErrorRate` over `records[i - w + 1 ... i]`.
  - Checks `avgErrorRate > rule.max_avg_error_rate + EPSILON` and fires only when `isTriggered && !wasTriggered`.

### 5.4 `evalP95Volatility(records, rule)`
- **Requirement:** Fires on the first day `(max(p95_ms) - min(p95_ms))` across the trailing `window_days` (**inclusive of today**) exceeds `max_range_ms`.
- **How it works:**
  - Same inclusive full-window check (`w - 1` calendar span).
  - Finds `minP95` and `maxP95` across `records[i - w + 1 ... i]`.
  - Checks `maxP95 - minP95 > rule.max_range_ms + EPSILON` and fires only when `isTriggered && !wasTriggered`.

### Why `EPSILON = 1e-12`?
JavaScript uses IEEE 754 floating-point numbers, where expressions like `(0.015 * 7) / 7` or `240 * 1.25` can occasionally differ by `~1e-16`. Adding/subtracting `1e-12` prevents false positives on exact boundary values (e.g., an average error rate of exactly `0.015` will not falsely trigger `> 0.015`).

---

## Step 6: Sorting & Formatting Output (`evaluateRules`, `formatAlert`, `alerts.js`)

- **Sorting:** All collected alerts are sorted by `date` ascending, then by `id` using `a.id.localeCompare(b.id, undefined, { numeric: true })` (so rule `"2"` comes before `"10"`, and string IDs also sort naturally).
- **Empty days:** Nothing is printed for days when no rules fire.
- **CLI Verification:** Created `sample_rules.json` and `sample_telemetry.csv` and ran:
  ```bash
  node alerts.js sample_telemetry.csv sample_rules.json
  ```
  Confirmed the output matches the exact format required by the PDF.

---

## Next Up
- Write comprehensive automated unit & edge-case tests in `alerts.test.js` (`node --test`).
- Write the concise, 1-page `README.md` required for submission.
