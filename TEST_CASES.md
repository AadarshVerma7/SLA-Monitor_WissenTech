# Test Cases & Edge-Case Coverage

This document provides a human-readable overview of all **16 automated tests** implemented in [alerts.test.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/alerts.test.js). Run the full suite anytime with:

```bash
node --test
```

---

## 1. Core Rule Behaviour (4 Tests)

| # | Test Case | Scenario | Expected Result | Why It Matters |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **`sla_breach` consecutive days & no re-fire** | `/v1/payments` has `p95_ms > 300` on `09-02`, `09-03`, and `09-04` (`consecutive_days: 2`). | Fires **once** on `2026-09-03`; does **not** fire again on `2026-09-04`. | Verifies the *"not already in breach the prior day"* rule so ongoing outages don't spam alerts. |
| 2 | **`pct_spike` baseline guard (`min_baseline_ms`)** | `/v1/fast` averages `10ms` for 3 days, then spikes to `50ms` (`+400%`), with `min_baseline_ms: 200`. | **No alert** fired. | Prevents false alarms when ultra-fast endpoints have a tiny absolute latency change. |
| 3 | **`error_budget_burn` first-day crossing** | `/v1/payments` 3-day mean crosses above `0.015` on `09-03` (`0.0167`) and stays above on `09-04` (`0.0233`). | Fires **once** on `2026-09-03` only. | Verifies edge-triggered behavior (*"fires on the first day ... crosses above"*). |
| 4 | **`p95_volatility` first-day exceedance** | `/v1/orders` 3-day range (`max - min`) exceeds `120ms` on `09-03` (`150ms`) and stays `150ms` on `09-04`. | Fires **once** on `2026-09-03` only. | Ensures volatility alerts fire on the transition day, not every day the window remains wide. |

---

## 2. Real-World & Edge-Case Tests (10 Tests)

| # | Edge Case | Scenario | Expected Result | Why It Matters |
| :--- | :--- | :--- | :--- | :--- |
| 5 | **Empty CSV file** | Completely empty string `""` and header-only CSV (`date,endpoint,p95_ms,error_rate`). | Returns `[]` (prints nothing, exits `0`). | Real exports can be empty on quiet days or misconfigured runs; tool should not crash. |
| 6 | **Duplicate dates for same endpoint** | Two rows for `/v1/payments` on `2026-09-01`. | Throws `Duplicate telemetry entry` error. | Prevents silent double-counting in rolling averages or broken consecutive-day logic. |
| 7 | **Out-of-order CSV dates** | Rows supplied as `09-03`, `09-01`, `09-02`. | Sorted chronologically per endpoint; fires `2026-09-03` alert. | Brief explicitly states *"dates may be out of order"*. |
| 8 | **Missing days in telemetry** | `/v1/payments` has data on `09-01`, skips `09-02`, then `09-03`, `09-04`. | `09-01` and `09-03` do **not** form a 2-day streak; `sla_breach` fires on `09-04` (`09-03`+`09-04`). 3-day `error_budget_burn` never fires. | Ensures calendar gaps break consecutive streaks and incomplete rolling windows. |
| 9 | **Insufficient historical data** | Only 3 days of data for rules requiring `window_days` of `4` or `5`. | **No alerts** fired. | Brief states *"All windowed rules require a full window of days before they are defined."* |
| 10 | **Exact threshold boundaries (`>` vs `>=`)** | Values land *exactly* on thresholds: `p95_ms === max_ms` (`250`), `range === max_range_ms` (`50`), `avg_error_rate === 0.015`, `pct_spike === +25%` with `baseline === min_baseline_ms` (`200`). | Only `pct_spike` (`>=`) fires; `sla_breach`, `error_budget_burn`, and `p95_volatility` (`>`) do **not** fire. | Tests strict (`>`) vs inclusive (`>=`) operators and IEEE 754 floating-point precision (`0.015`). |
| 11 | **Multiple rules firing on same day** | Rules `"10"` and `"2"` both fire on `2026-09-02`. | Output orders `"2"` before `"10"` (numeric/natural `id` order). | Verifies deterministic sorting (`date`, then `id`) even with multi-digit IDs. |
| 12 | **Cooldown overlapping ongoing breach** | Fires `09-01` (`cooldown_days: 3`), recovers `09-02`, breaches again `09-03` (suppressed: only 2d elapsed) & stays in breach `09-04` (3d elapsed, but already in breach on `09-03`), recovers `09-05`, breaches `09-06`. | Fires on `09-01` and `09-06` only (not `09-03` or `09-04`). | Verifies cooldown + *"not already in breach the prior day"* interaction. |
| 13 | **Endpoint with no telemetry records** | Rule targets `/v1/nonexistent`, which is absent from the CSV. | Safely ignored (`[]`), no crash. | Rules config may include retired or low-traffic endpoints with no rows in a given export. |
| 14 | **Invalid JSON configuration** | `rules.json` contains malformed JSON (`{ not valid json `). | CLI prints `Error: ...` to `stderr` and exits with non-zero code. | Ensures clean failure instead of silent wrong output or unhandled stack traces. |

---

## 3. Input Robustness & End-to-End CLI Tests (2 Tests)

| # | Test Case | Scenario | Expected Result | Why It Matters |
| :--- | :--- | :--- | :--- | :--- |
| 15 | **Windows `CRLF` & invalid calendar dates** | CSV with `\r\n` line endings and trailing blank lines; CSV with `2026-02-30`. | `CRLF` parses cleanly; `2026-02-30` throws `Invalid calendar date`. | Windows CSVs often use `\r\n`; JS `Date.UTC` would silently roll `Feb 30` to `Mar 2` without explicit validation. |
| 16 | **CLI end-to-end on sample files** | Runs `node alerts.js sample_telemetry.csv sample_rules.json` as a child process. | Exits `0` and prints the exact 4 expected alert lines. | Confirms the full CLI pipeline works from a clean command invocation. |
