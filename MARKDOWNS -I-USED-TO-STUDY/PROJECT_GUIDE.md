# API Latency SLA Monitor — Project Guide & Plan

This document breaks down the **Wissen Technology Campus Assessment** brief, explains every technical term you need to know (especially for your 6-minute presentation and Q&A), lists all functional & non-functional requirements, and outlines the recommended tech stack and step-by-step development plan.

---

## 1. What Is This Project About?

You are building a **command-line tool (CLI)** that monitors the health of API endpoints over time.

1. It reads a **CSV file** (`telemetry.csv`) containing daily performance metrics (`p95_ms` latency and `error_rate`) for different API endpoints.
2. It reads a **JSON file** (`rules.json`) containing alert rules (thresholds and time windows).
3. For each endpoint and each day (in chronological order), it evaluates the rules and **prints one line per alert** that fires, sorted by **date**, then **rule ID**.

> **What Wissen is actually evaluating:**  
> They explicitly expect you to use AI. They are **not** grading how much code you wrote. They are grading:
> - **How you verified the code** (your test suite and edge cases).
> - **How well you understand it** (your 6-minute presentation + 6-minute live Q&A).
> - **Your honesty and precision** in the 1-page `README.md` (what the AI got wrong and how you caught/fixed it).

---

## 2. Key Terms You Should Know (Presentation Cheat Sheet)

If an interviewer asks *"What does p95 mean?"* or *"Why is there a cooldown?"*, here are crisp, accurate answers:

| Term | Plain-English Meaning |
| :--- | :--- |
| **CLI (Command-Line Interface)** | A program run from the terminal with arguments, e.g., `node alerts.js telemetry.csv rules.json`, with no GUI. |
| **API Endpoint** | A specific URL path on a backend service, such as `/v1/payments` or `/v1/orders`. |
| **Telemetry** | Automated health/performance measurements collected from a system over time (here: daily latency and error rate). |
| **SLA (Service Level Agreement)** | A reliability/performance target promised to users (e.g., "payments latency must stay under 300ms"). **SLA degradation** means performance is slipping toward or past that limit. |
| **`p95_ms` (95th Percentile Latency)** | Response time in milliseconds such that **95% of requests were faster** than this number and **5% were slower**. Engineers use p95 instead of the average because averages hide slow "tail" spikes. |
| **`error_rate`** | The fraction of requests that failed on that day (e.g., `0.004` = 0.4%, `0.015` = 1.5%). |
| **Trailing Window (`window_days`)** | A rolling lookback period of the last $N$ days. **Watch out:** `pct_spike` excludes today, while `error_budget_burn` and `p95_volatility` include today. |
| **Baseline Mean** | The average `p95_ms` over the trailing window. Used in `pct_spike` to represent "normal" recent latency. `min_baseline_ms` prevents false alarms when normal latency is tiny (e.g., 10ms jumping to 15ms is +50%, but still fast). |
| **Consecutive Days** | Number of days in a row a threshold is broken before alerting (filters out single-day blips). |
| **Cooldown (`cooldown_days`)** | Minimum number of days that must pass after a rule fires before it is allowed to fire again (prevents alert spam). |
| **Error Budget Burn** | How quickly you are spending your allowed error allowance. Here, it triggers when the rolling average `error_rate` crosses above `max_avg_error_rate`. |
| **Volatility (Range)** | `max(p95_ms) - min(p95_ms)` over the window—measures how unstable or jittery response times are, even if the average looks fine. |
| **Edge-Triggered ("first day...")** | The alert fires **on the day the condition transitions from false to true** (or crosses the threshold), rather than firing repeatedly every single day it remains bad. |

---

## 3. Exact Requirements from the PDF

### A. Inputs

1. **Telemetry File (CSV)**
   - Columns: `date,endpoint,p95_ms,error_rate`
   - One row per endpoint per day.
   - **Dates may be out of order** — your tool must sort each endpoint's records chronologically (by `date`) before evaluating rules.
   - Example:
     ```csv
     date,endpoint,p95_ms,error_rate
     2026-09-01,/v1/payments,180,0.004
     2026-09-01,/v1/orders,240,0.012
     2026-09-02,/v1/payments,310,0.006
     2026-09-03,/v1/payments,325,0.008
     ```

2. **Rules File (JSON)**
   - A JSON array containing any number of rule objects.
   - Each rule has `id` (string), `endpoint` (string), `type` (string), and rule-specific fields.

### B. The 4 Rule Types & Exact Logic

> **Global Window Rule:** *"All windowed rules require a full window of days before they are defined."*

1. **`sla_breach`**
   - **Fields:** `max_ms`, `consecutive_days`, `cooldown_days`
   - **Rule:** Fires when `p95_ms > max_ms` (strictly greater) for `consecutive_days` in a row, **not already in breach the prior day**, and at least `cooldown_days` have elapsed since this rule last fired.
   - **Output format:** `<date> <id> <endpoint> sla_breach > <max_ms>ms (<consecutive_days>d)`
   - *Example:* `2026-09-03 1 /v1/payments sla_breach > 300ms (2d)`

2. **`pct_spike`**
   - **Fields:** `window_days`, `increase_pct`, `min_baseline_ms`
   - **Rule:** Fires on the **first day** `p95_ms` exceeds its trailing `window_days` mean (**excluding today**) by $\ge$ `increase_pct`%, **only if** that baseline mean $\ge$ `min_baseline_ms`.
   - *Math check:* `baseline_mean >= min_baseline_ms` AND `p95_ms >= baseline_mean * (1 + increase_pct / 100)` (or `(p95_ms - baseline_mean) / baseline_mean * 100 >= increase_pct`).
   - *Full window check:* Needs `window_days` prior days before today.
   - **Output format:** `<date> <id> <endpoint> pct_spike >= <increase_pct>% (<window_days>d)`
   - *Example:* `2026-09-06 2 /v1/orders pct_spike >= 25% (5d)`

3. **`error_budget_burn`**
   - **Fields:** `window_days`, `max_avg_error_rate`
   - **Rule:** Fires on the **first day** the trailing `window_days` mean of `error_rate` (**inclusive of today**) crosses above (`>`) `max_avg_error_rate`.
   - *Full window check:* Needs `window_days` days including today.
   - **Output format:** `<date> <id> <endpoint> error_budget_burn > <max_avg_error_rate> (<window_days>d)`
   - *Example:* `2026-09-07 3 /v1/payments error_budget_burn > 0.015 (7d)`

4. **`p95_volatility`**
   - **Fields:** `window_days`, `max_range_ms`
   - **Rule:** Fires on the **first day** `(max(p95_ms) - min(p95_ms))` across the trailing `window_days` (**inclusive of today**) exceeds (`>`) `max_range_ms`.
   - *Full window check:* Needs `window_days` days including today.
   - **Output format:** `<date> <id> <endpoint> p95_volatility > <max_range_ms>ms (<window_days>d)`
   - *Example:* `2026-09-09 4 /v1/orders p95_volatility > 120ms (4d)`

### C. Output Requirements
- Print **one line per alert**, ordered by **date** (ascending), then **rule `id`**.
- **Print nothing** for days on which no rule fires.
- Exact spacing matters: `<date> <id> <endpoint> <details>` (single space between each field).

### D. Submission, Testing & Documentation Requirements
- **One-command execution** from a clean download (e.g., `node alerts.js telemetry.csv rules.json`). State any install steps if needed (best if zero install needed!).
- **Tests:** Must include automated tests. Evaluators read the tests **before** reading the code. Think about what could go wrong with real data.
- **README.md (max 1 page):**
  1. How to run it (and how to run tests).
  2. How you used the AI assistant (prompts in brief).
  3. What the AI assistant got wrong.
  4. What you changed and why.
- **Deadline:** Submit by **14:00 tomorrow** as a `.zip` file or repository link to the Wissen coordinator.

---

## 4. Recommended Tech Stack

Since you are already familiar with **Node.js and JavaScript** and have a tight deadline (**14:00 tomorrow**) plus a live Q&A where you must explain every line:

### Best Choice: **Node.js (Plain JavaScript, Zero External Dependencies)**
- **Why it wins here:**
  1. **You already know it:** You can confidently explain every function, loop, and array method in the 6-minute Q&A.
  2. **Zero install friction:** Using built-in `fs` (file reading) and `node:test` + `node:assert/strict` (built-in test runner in Node 18+), the evaluator can unzip your repo and immediately run:
     - `node alerts.js telemetry.csv rules.json`
     - `node --test`
     No `node_modules`, no `npm install` failures, no dependency bloat.
  3. **Simple, readable code:** Parsing a 4-column CSV and a JSON array in plain JS takes ~20 lines without needing heavy libraries.

*(Alternative: Python 3 is also great for CLI scripts, but since you don't already know it well and the PDF explicitly warns that "A polished tool you cannot explain scores below a rough one you understand completely", sticking to **Node.js** is the smartest strategic move.)*

---

## 5. Step-by-Step Development Plan

Follow these steps in order so you finish well before tomorrow's 14:00 deadline with time to spare for rehearsing your presentation:

### Step 1: Verify Your Node.js Environment
- Check `node -v` in your terminal (Node 18+ or 20+ recommended so `node --test` works out of the box).
- Initialize `package.json` if needed (e.g., `"type": "module"` if using `import`, or stick to CommonJS `require()` so it works on any Node version without config).

### Step 2: Design & Clarify Edge Cases Before Coding
Think through what can go wrong with real/unseen telemetry data:
- **Out-of-order dates** in the CSV (must sort by date ascending per endpoint).
- **Missing days / gaps in dates** (e.g., `2026-09-01` then `2026-09-04` — is a "window" N *consecutive calendar days* or N *available data rows*? Document your assumption clearly and test it!).
- **Duplicate rows** for the same `(date, endpoint)` or malformed/empty lines (e.g., trailing newline in CSV, `\r\n` Windows line endings).
- **Floating-point precision** in JS (e.g., `0.015` vs `0.015000000000000002` when averaging `error_rate` or computing `pct_spike`).
- **Rule sorting:** When multiple rules fire on the same day, sort by `id` (handle numeric vs string IDs cleanly).
- **Multiple endpoints & multiple rules:** Ensure state (like `cooldown_days`, breach streak, or "first day" flags) is tracked **per rule**, never shared across rules or endpoints.
- **No matching endpoint** in telemetry for a rule, or empty CSV / empty rules array.
- **Re-arming ("first day" rules):** After `pct_spike`, `error_budget_burn`, or `p95_volatility` fires and later drops back below the threshold, can it fire again if it crosses above a second time? Make sure your logic handles both the initial crossing and recovery cleanly, and write tests for it.

### Step 3: Build Modular Code (`alerts.js` + `evaluator.js`)
Split the code cleanly so it is easy to test and explain:
1. **`parseTelemetry(csvText)`**: Handles `\r\n`, trims blank lines, validates columns, converts `p95_ms` and `error_rate` to numbers, groups by `endpoint`, and sorts by `date`.
2. **`evaluateRules(telemetryByEndpoint, rules)`**: Evaluates each rule independently against its endpoint's sorted daily records and collects `{ date, id, endpoint, message }` objects.
3. **4 small, single-purpose rule functions**:
   - `evalSlaBreach(records, rule)`
   - `evalPctSpike(records, rule)`
   - `evalErrorBudgetBurn(records, rule)`
   - `evalP95Volatility(records, rule)`
4. **`alerts.js` (CLI entry point)**: Reads `process.argv[2]` and `process.argv[3]`, calls the parser & evaluator, sorts alerts by `date` then `id`, and prints them.

### Step 4: Write Comprehensive Tests (`alerts.test.js`)
Write tests **with real scenarios and edge cases** (remember: evaluators read tests first!):
- Happy-path tests for all 4 rule types matching the PDF examples.
- Out-of-order CSV dates.
- Insufficient history (window not yet full — should not fire).
- `sla_breach`: doesn't fire on day 1 of breach, fires on day `consecutive_days`, doesn't re-fire while still in breach, respects `cooldown_days` after recovering and breaching again.
- `pct_spike`: baseline below `min_baseline_ms` (should NOT fire even if % increase is huge), exact boundary `>= increase_pct`.
- `error_budget_burn` & `p95_volatility`: fires only on the first day it crosses, not every subsequent day.
- Sorting output by `date` then `id`, and printing nothing when no rules fire.
- Malformed input / trailing newlines / missing endpoint.

### Step 5: Keep Track of "What the AI Got Wrong"
While building with AI, **actively watch for bugs** (e.g., off-by-one errors in `pct_spike` excluding today vs including today, forgetting `cooldown_days`, not handling `\r\n` in CSV, or firing `error_budget_burn` every day instead of the first day). Note down:
- The prompt you gave.
- The bug the AI produced.
- How your test caught it and what you changed.
*(This directly answers both the README requirement and 1/3 of your 6-minute presentation!)*

### Step 6: Write the 1-Page `README.md`
Keep it concise (under 1 page when printed/viewed) covering the 4 required sections:
1. How to run & test.
2. Brief summary of prompts used.
3. What the AI got wrong.
4. What you changed and why.

### Step 7: Final Clean-Download Check & Presentation Prep
- Copy your project to a fresh folder (or test from a clean zip extract) and run `node alerts.js sample_telemetry.csv sample_rules.json` and `node --test`.
- Rehearse your **6-minute presentation** (2 min: what it does & architecture; 2 min: how you verified it & edge-case tests; 2 min: one thing the AI got wrong & how you fixed it).
