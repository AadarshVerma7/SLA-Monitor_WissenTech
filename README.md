# API Latency SLA Monitor

A zero-dependency Node.js CLI tool that evaluates daily API latency (`p95_ms`) and `error_rate` telemetry against SLA degradation rules (`sla_breach`, `pct_spike`, `error_budget_burn`, `p95_volatility`) and prints fired alerts sorted by date and rule ID.

---

## How to Run

**Prerequisites:** Node.js **v18+** (tested on `v22.18.0`). No external packages or `npm install` required.

```bash
# Run against any telemetry CSV and rules JSON
node alerts.js <telemetry.csv> <rules.json>

# Example using the included sample files
node alerts.js sample_telemetry.csv sample_rules.json

# Run the automated test suite (16 tests)
node --test
```

**Sample Output:**
```text
2026-09-03 1 /v1/payments sla_breach > 300ms (2d)
2026-09-06 2 /v1/orders pct_spike >= 25% (5d)
2026-09-07 3 /v1/payments error_budget_burn > 0.015 (7d)
2026-09-09 4 /v1/orders p95_volatility > 120ms (4d)
```

---

## Project Flow

```mermaid
flowchart LR
  CSV["telemetry.csv<br/>(Out-of-order rows OK)"] --> CLI["alerts.js<br/>(CLI Args · File I/O · Exit)"]
  JSON["rules.json<br/>(Array of rule configs)"] --> CLI
  CLI --> EVAL["evaluator.js<br/>1. parseTelemetry() + UTC Sort<br/>2. 4 Independent Rule Evaluators<br/>3. Gap & Float Precision Checks<br/>4. Sort by date, then rule id"]
  EVAL --> OUT["stdout<br/>(1 line per alert)"]
```

---

## How I Used the AI Assistant

1. **Spec & Design:** Asked the assistant to extract all requirements, rule formulas, and edge cases from the build brief and recommend a stack suited for a one-command clean run (zero-dependency Node.js).
2. **Implementation:** Prompted it to separate pure parsing/rule logic ([evaluator.js](./evaluator.js)) from the CLI wrapper ([alerts.js](./alerts.js)) and document each function line-by-line so I could verify and explain every decision.
3. **Verification:** Supplied 10 real-world failure/edge-case scenarios (empty CSV, duplicate dates, out-of-order dates, missing-day gaps, exact thresholds, overlapping cooldowns, invalid JSON) to build [alerts.test.js](./alerts.test.js).

---

## What the Assistant Got Wrong

When generating `sample_telemetry.csv` to match the 4-alert example in the brief, the assistant dropped `/v1/orders` back to `240ms` on `2026-09-07` and `09-08`, then jumped to `370ms` on `2026-09-09`. Because `370ms` was `+46.8%` above the 5-day trailing mean (`252ms`), running the CLI produced **5 alerts instead of 4**—firing `pct_spike` a second time on `2026-09-09` alongside `p95_volatility`.

---

## What I Changed and Why

- **Fixed sample test data:** Caught the duplicate `pct_spike` in the CLI output, traced the math to verify `evaluator.js` was behaving correctly (re-arming after recovery), and updated `sample_telemetry.csv` (`290, 280, 170` on `09-07`–`09-09`) so `p95_volatility` triggers (`300 - 170 = 130 > 120`) without a second upward spike.
- **Hardened & verified edge cases:** Added automated tests in `alerts.test.js` for calendar-day gap detection (so missing days break streaks and rolling windows), IEEE 754 floating-point boundary checks (`0.015` exact match), duplicate `(endpoint, date)` rejection, and numeric rule ID sorting (`"2"` before `"10"`).
