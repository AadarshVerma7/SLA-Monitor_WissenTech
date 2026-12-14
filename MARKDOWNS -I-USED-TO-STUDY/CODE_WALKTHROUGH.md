# Line-by-Line Code Walkthrough

This document explains **every single line and function** in [alerts.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/alerts.js) and [evaluator.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/evaluator.js)—what it does and **why** it is written that way.

---

## Part 1: [alerts.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/alerts.js) (CLI Entry Point — 34 lines)

`alerts.js` is intentionally tiny: its only job is to read files from the command line, pass the text to `evaluator.js`, and print the results.

| Lines | Code | What It Does & Why |
| :--- | :--- | :--- |
| **1** | `'use strict';` | Enables JavaScript strict mode so silent mistakes (like assigning to undeclared variables) throw errors immediately. |
| **3** | `const fs = require('fs');` | Imports Node's built-in file system module (zero external dependencies). |
| **4** | `const { parseTelemetry, evaluateRules, formatAlert } = require('./evaluator');` | Imports the 3 functions we need from our logic module `evaluator.js`. |
| **6–7** | `function main() { const args = process.argv.slice(2);` | `process.argv` is `[nodeExecutable, scriptPath, ...userArgs]`. `.slice(2)` strips the first two items, leaving only the arguments the user passed (`telemetry.csv` and `rules.json`). |
| **8–11** | `if (args.length !== 2) { console.error(...); process.exit(1); }` | Checks that the user provided exactly 2 file paths. If not, prints a usage hint to `stderr` (standard error) and exits with code `1` (failure). |
| **13** | `const [telemetryPath, rulesPath] = args;` | Array destructuring to name the two file paths clearly. |
| **15–17** | `try { const csvText = fs.readFileSync(telemetryPath, 'utf8'); const rulesText = fs.readFileSync(rulesPath, 'utf8');` | Reads both files synchronously as UTF-8 text. Synchronous (`readFileSync`) is ideal for a short-lived CLI script because everything happens sequentially and errors are caught in one `try/catch`. |
| **19–21** | `const telemetryByEndpoint = parseTelemetry(csvText); const rules = JSON.parse(rulesText); const alerts = evaluateRules(telemetryByEndpoint, rules);` | 1. Parses and sorts the CSV data by endpoint & date.<br>2. Parses the JSON rules array.<br>3. Evaluates all rules and gets back the sorted list of fired alerts. |
| **23–25** | `for (const alert of alerts) { console.log(formatAlert(alert)); }` | Prints each alert as a single formatted line to `stdout`. If `alerts` is empty, the loop runs 0 times and **nothing is printed** (matching the spec). |
| **26–29** | `} catch (err) { console.error(\`Error: \${err.message}\`); process.exit(1); }` | Catches any file-not-found, JSON syntax, or CSV validation errors, prints a clean message to `stderr`, and exits with code `1`. |
| **32–34** | `if (require.main === module) { main(); }` | Runs `main()` **only** when `alerts.js` is executed directly (`node alerts.js ...`), not if another file ever `require('./alerts')`s it. |

---

## Part 2: [evaluator.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/evaluator.js) (Core Logic — 327 lines)

### 2.1 Constants (Lines 1–4)
- **Line 1:** `'use strict';` — Strict mode.
- **Line 3:** `const EPSILON = 1e-12;` — Tiny tolerance used in floating-point comparisons. In JavaScript, `(0.015 * 7) / 7` can evaluate to `0.015000000000000002` due to IEEE 754 binary rounding. Using `EPSILON` prevents exact boundary values from falsely triggering `>` or missing `>=`.
- **Line 4:** `const MS_PER_DAY = 24 * 60 * 60 * 1000;` — Number of milliseconds in one UTC day (`86,400,000`).

---

### 2.2 `parseIsoDateUtc(dateStr)` (Lines 10–28)
Converts a `YYYY-MM-DD` string into UTC midnight milliseconds and validates it.

- **Line 11:** `const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);` — Regex checks that the string is strictly 4 digits, `-`, 2 digits, `-`, 2 digits, and captures year, month, day.
- **Lines 12–14:** If it doesn't match, throws a clear error.
- **Lines 15–17:** Converts the captured strings into numbers (`year`, `month`, `day`).
- **Line 18:** `const ms = Date.UTC(year, month - 1, day);` — Creates a UTC timestamp at midnight. (`month - 1` because JavaScript months are 0-indexed: January = `0`, September = `8`). Using **UTC** avoids Daylight Saving Time (DST) bugs where a local day can be 23 or 25 hours long.
- **Lines 19–26:** `const check = new Date(ms);` — JavaScript's `Date.UTC(2026, 1, 30)` silently rolls over February 30 to March 2! Checking that `getUTCFullYear()`, `getUTCMonth()`, and `getUTCDate()` still match the input catches invalid calendar dates like `2026-02-30`.
- **Line 27:** Returns `ms`.

### 2.3 `daysBetween(dateA, dateB)` (Lines 33–35)
- **Line 34:** `return Math.round((parseIsoDateUtc(dateB) - parseIsoDateUtc(dateA)) / MS_PER_DAY);` — Subtracts the two UTC timestamps and divides by `MS_PER_DAY` to get the exact number of calendar days between `dateA` and `dateB` (e.g., `2026-09-01` to `2026-09-03` = `2`).

---

### 2.4 `parseTelemetry(csvText)` (Lines 41–105)
Reads raw CSV text, validates every row, groups by endpoint, and sorts chronologically.

- **Lines 42–45:** Splits `csvText` on `/\r?\n/` (handles both Windows `\r\n` and Unix `\n` line endings), trims whitespace from each line, and removes empty lines (e.g., trailing newline at EOF).
- **Lines 47–49:** If the file had no non-empty lines, returns an empty `Map`.
- **Lines 51–55:** Splits the header row by `,`, trims each column name, and finds the index of `date`, `endpoint`, `p95_ms`, and `error_rate`. Looking up by name means even if columns are reordered, it still works.
- **Lines 57–61:** If any required column is missing, throws a descriptive error.
- **Lines 63–64:**
  - `byEndpoint = new Map()` — Stores `endpoint -> array of daily records`.
  - `seenKeys = new Set()` — Tracks `"endpoint::date"` pairs to detect duplicate rows.
- **Line 66:** Loops from `i = 1` (skipping header at `0`) to `lines.length - 1`.
- **Lines 67–70:** Splits the row by `,`, trims each cell, and throws if the column count doesn't match the header.
- **Lines 72–75:** Extracts `date`, `endpoint`, and converts `p95_ms` and `error_rate` to `Number`.
- **Lines 77–86:** Validates every field:
  - `parseIsoDateUtc(date)` ensures valid `YYYY-MM-DD`.
  - `!endpoint` catches blank endpoint names.
  - `!Number.isFinite(p95_ms) || p95_ms < 0` catches `NaN`, `Infinity`, or negative latency.
  - `!Number.isFinite(error_rate) || error_rate < 0 || error_rate > 1` catches `NaN` or out-of-range error rates (must be `0..1`).
- **Lines 88–92:** Builds `dedupKey = "${endpoint}::${date}"`. If already seen in `seenKeys`, throws a duplicate-entry error; otherwise adds it.
- **Lines 94–97:** Creates the array for `endpoint` if not present, then pushes `{ date, endpoint, p95_ms, error_rate }`.
- **Lines 100–102:** Loops over every endpoint's array and sorts it chronologically (`a.date < b.date ? -1 : ...`). Because ISO `YYYY-MM-DD` strings sort alphabetically in chronological order, string comparison is fast and exact.
- **Line 104:** Returns `byEndpoint`.

---

### 2.5 `evalSlaBreach(records, rule)` (Lines 110–150)
Fires when `p95_ms > max_ms` for `consecutive_days` in a row (not already in breach the prior day) and at least `cooldown_days` have elapsed since it last fired.

- **Lines 111–115:** State variables (scoped to this single rule & endpoint):
  - `alerts = []`: collected alerts.
  - `streak = 0`: how many consecutive days `p95_ms > max_ms`.
  - `inBreach = false`: whether the rule was *already* in breach on the previous day.
  - `prevDate = null`: date of the previous record (to detect missing-day gaps).
  - `lastFiredDate = null`: last date this rule fired (for `cooldown_days`).
- **Line 117:** Iterates through each day's record `rec` in chronological order.
- **Lines 118–122:** Checks `isConsecutiveDay = prevDate !== null && daysBetween(prevDate, rec.date) === 1`. If there is a gap (missing day) or this is the first day, resets `streak = 0` and `inBreach = false` because days across a gap are not consecutive.
- **Line 124:** Checks `rec.p95_ms > rule.max_ms` (strictly greater, per spec).
- **Lines 125–128:**
  - `streak += 1`: increments consecutive breach days.
  - `nowInBreach = streak >= rule.consecutive_days`: true once we've hit the required consecutive days.
  - `cooldownElapsed`: true if it has never fired (`lastFiredDate === null`) OR `daysBetween(lastFiredDate, rec.date) >= rule.cooldown_days`.
- **Lines 130–138:** Fires **only if** `nowInBreach` is true, `!inBreach` (wasn't already in breach yesterday), and `cooldownElapsed` is true. Records `lastFiredDate = rec.date`.
- **Line 140:** Updates `inBreach = nowInBreach` so if `p95_ms` stays high tomorrow, `!inBreach` will be `false` and it won't re-fire.
- **Lines 141–144:** If `rec.p95_ms <= rule.max_ms`, the breach ended—resets `streak = 0` and `inBreach = false`.
- **Line 146:** Saves `prevDate = rec.date` for the next iteration.
- **Line 149:** Returns `alerts`.

---

### 2.6 `evalPctSpike(records, rule)` (Lines 155–192)
Fires on the first day `p95_ms` exceeds its trailing `window_days` mean (**excluding today**) by $\ge$ `increase_pct`%, only if that baseline mean $\ge$ `min_baseline_ms`.

- **Lines 156–158:** Initializes `alerts`, `w = rule.window_days`, and `wasTriggered = false` (tracks whether the rule was already triggered yesterday so we only fire on the *first* day).
- **Line 160:** Loops `i` from `0` to `records.length - 1`.
- **Lines 161–167:** `hasFullWindow = i >= w && daysBetween(records[i - w].date, records[i].date) === w`.
  - Why `i >= w`? Because we need `w` prior days (`i - w` through `i - 1`) *before* today (`i`).
  - Why `daysBetween === w`? Since dates are unique and sorted, if `records[i - w]` is `w` calendar days before `records[i]`, there are no missing days in between.
  - If `!hasFullWindow`, resets `wasTriggered = false` and `continue`s (windowed rules are undefined until a full window exists).
- **Lines 169–173:** Sums `records[j].p95_ms` for `j` from `i - w` to `i - 1` (**excluding** `i`, i.e., excluding today) and divides by `w` to get `baselineMean`.
- **Line 174:** Computes `threshold = baselineMean * (1 + rule.increase_pct / 100)`. (For `25%`, that's `baselineMean * 1.25`).
- **Lines 175–177:** `isTriggered` is true only if `baselineMean >= rule.min_baseline_ms - EPSILON` AND `records[i].p95_ms >= threshold - EPSILON`.
- **Lines 179–186:** If `isTriggered && !wasTriggered`, pushes the alert with message `pct_spike >= ${rule.increase_pct}% (${w}d)`.
- **Line 188:** Updates `wasTriggered = isTriggered` for tomorrow.
- **Line 191:** Returns `alerts`.

---

### 2.7 `evalErrorBudgetBurn(records, rule)` (Lines 197–231)
Fires on the first day the trailing `window_days` mean of `error_rate` (**inclusive of today**) crosses above `max_avg_error_rate`.

- **Lines 198–200:** Initializes `alerts`, `w = rule.window_days`, and `wasTriggered = false`.
- **Lines 202–209:** `hasFullWindow = i >= w - 1 && daysBetween(records[i - w + 1].date, records[i].date) === w - 1`.
  - Because this window **includes today**, `w` days ending at `i` start at `i - w + 1`, and the calendar span from start to end is `w - 1` days (e.g., a 7-day window from Sept 1 to Sept 7 has `7 - 1 = 6` days between Sept 1 and Sept 7).
- **Lines 211–215:** Sums `records[j].error_rate` for `j` from `i - w + 1` to `i` (inclusive of today) and divides by `w` to get `avgErrorRate`.
- **Line 216:** `isTriggered = avgErrorRate > rule.max_avg_error_rate + EPSILON` (strictly greater: "crosses above").
- **Lines 218–225:** Fires only on the transition (`isTriggered && !wasTriggered`).
- **Line 227:** Updates `wasTriggered = isTriggered`.
- **Line 230:** Returns `alerts`.

---

### 2.8 `evalP95Volatility(records, rule)` (Lines 236–272)
Fires on the first day `max(p95_ms) - min(p95_ms)` across the trailing `window_days` (**inclusive of today**) exceeds `max_range_ms`.

- **Lines 237–248:** Same inclusive full-window check (`i >= w - 1` and `daysBetween === w - 1`) and `wasTriggered` edge-trigger tracking.
- **Lines 250–255:** Scans the `w` days (`i - w + 1` through `i`) to find the minimum (`minP95`) and maximum (`maxP95`) latency in the window.
- **Lines 256–257:** Computes `range = maxP95 - minP95` and checks `range > rule.max_range_ms + EPSILON`.
- **Lines 259–266:** Fires only if `isTriggered && !wasTriggered`.
- **Line 268:** Updates `wasTriggered = isTriggered`.
- **Line 271:** Returns `alerts`.

---

### 2.9 `RULE_EVALUATORS` & `evaluateRules(telemetryByEndpoint, rules)` (Lines 274–313)
Dispatches each rule to its evaluator function and sorts all resulting alerts.

- **Lines 274–279:** `RULE_EVALUATORS` is a lookup object mapping each rule `type` string to its function. This avoids a long `if / else if` chain and makes adding new rule types easy.
- **Lines 285–287:** Validates that `rules` is an array.
- **Lines 291–303:** Loops through each `rule`:
  - Looks up `evaluator = RULE_EVALUATORS[rule.type]`; throws if the rule type is unknown.
  - Gets `records = telemetryByEndpoint.get(rule.endpoint)`. If there is no telemetry for that endpoint, `continue`s (no alerts).
  - Calls `evaluator(records, rule)` and spreads (`...`) the returned alerts into `alerts`.
- **Lines 305–310:** Sorts all alerts:
  - Primary key: `date` ascending (`a.date < b.date ? -1 : 1`).
  - Tie-breaker: `id` ascending using `localeCompare(..., { numeric: true })` so `"2"` comes before `"10"`, while string IDs like `"rule-a"` also sort cleanly.
- **Line 312:** Returns `alerts`.

### 2.10 `formatAlert(alert)` & Exports (Lines 318–327)
- **Lines 318–320:** Formats an alert object as `"${alert.date} ${alert.id} ${alert.endpoint} ${alert.message}"`.
- **Lines 322–327:** Exports `parseTelemetry`, `evaluateRules`, `formatAlert`, and `daysBetween` so `alerts.js` and our test suite can import them.
