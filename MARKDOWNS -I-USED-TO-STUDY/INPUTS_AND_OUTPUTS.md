# Inputs & Outputs Explained

This guide breaks down **every single field and term** in the input files and output lines of the **API Latency SLA Monitor**, what it means, and **why it is important** in real-world backend monitoring (and in your presentation).

---

## 1. Input 1: Telemetry File (`telemetry.csv`)

The telemetry file is a **CSV (Comma-Separated Values)** file containing one row per API endpoint per day.

```csv
date,endpoint,p95_ms,error_rate
2026-09-01,/v1/payments,180,0.004
2026-09-01,/v1/orders,240,0.012
2026-09-02,/v1/payments,310,0.006
2026-09-03,/v1/payments,325,0.008
```

### Every Term in `telemetry.csv`

| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`date`** | Calendar date in `YYYY-MM-DD` format (ISO 8601). | **Establishes the timeline.** Because the brief warns that dates in the CSV *may be out of order*, sorting by `date` per endpoint is mandatory before evaluating consecutive days or rolling windows. ISO `YYYY-MM-DD` also sorts chronologically as plain text and avoids `MM/DD` vs `DD/MM` ambiguity. |
| **`endpoint`** | The API route/path being measured (e.g., `/v1/payments`, `/v1/orders`). | **Isolates services.** Different endpoints have completely different performance profiles (e.g., `/v1/payments` calling a bank is naturally slower than `/v1/health`). Grouping by `endpoint` ensures one slow endpoint doesn't pollute another endpoint's averages or streaks. |
| **`p95_ms`** | **95th percentile latency** in milliseconds. On that day, 95% of requests finished faster than this number and 5% were slower. | **Measures tail latency.** Averages (`mean`) hide user pain—if 95% of requests take 50ms and 5% take 5,000ms, the average looks okay (~300ms), but 1 in 20 users is waiting 5 seconds. Meanwhile, `p100` (max) is too noisy because of one random outlier. `p95` is the industry sweet spot for SLA monitoring. |
| **`error_rate`** | Fraction of requests that failed on that day, expressed as a decimal between `0` and `1` (e.g., `0.004` = `0.4%`, `0.015` = `1.5%`). | **Normalizes across traffic volume.** Raw error counts (e.g., "50 errors") are meaningless without knowing total traffic—50 errors out of 100 requests is catastrophic (50%), while 50 out of 1,000,000 is normal (0.005%). Using a rate makes thresholds fair even as traffic grows. |

---

## 2. Input 2: Rules File (`rules.json`)

The rules file is a **JSON array** of rule objects. Each object configures one alert rule for one endpoint.

### Common Fields (Present on Every Rule)

| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`id`** | Unique identifier for the rule (e.g., `"1"`, `"2"`). | **Traceability & deterministic sorting.** When multiple rules fire on the same day, `id` is printed in the alert and used as the tie-breaker for output ordering (`date` first, then `id`). In production, on-call engineers use `id` to look up which exact rule/runbook triggered. |
| **`endpoint`** | The specific API endpoint this rule monitors. | **Targets the right service.** Allows you to set strict thresholds for critical endpoints (like `/v1/payments`) and looser ones for less sensitive endpoints. |
| **`type`** | Which of the 4 evaluation algorithms to run (`sla_breach`, `pct_spike`, `error_budget_burn`, `p95_volatility`). | **Catches different failure modes.** A system can fail by being consistently slow (`sla_breach`), suddenly jumping (`pct_spike`), steadily failing (`error_budget_burn`), or becoming erratic (`p95_volatility`). |

---

### Rule-Specific Fields

#### A. `sla_breach`
```json
{"id": "1", "endpoint": "/v1/payments", "type": "sla_breach", "max_ms": 300, "consecutive_days": 2, "cooldown_days": 3}
```
| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`max_ms`** | The latency ceiling in milliseconds. A day is in violation if `p95_ms > max_ms`. | **Defines the SLA contract.** Crossing this number means users are experiencing unacceptable slowness. |
| **`consecutive_days`** | How many days in a row `p95_ms` must stay above `max_ms` before firing. | **Filters out 1-day blips.** A single bad day could be a temporary network hiccup or deployment spike. Requiring consecutive days ensures you only alert on sustained degradation, and firing only when *not already in breach the prior day* avoids repeating the same alert every day of a week-long outage. |
| **`cooldown_days`** | Minimum calendar days that must pass after this rule fires before it can fire again. | **Prevents alert fatigue.** If an endpoint flaps above and below `max_ms` every few days, cooldown stops it from spamming engineers repeatedly for the same ongoing issue. |

#### B. `pct_spike`
```json
{"id": "2", "endpoint": "/v1/orders", "type": "pct_spike", "window_days": 5, "increase_pct": 25, "min_baseline_ms": 200}
```
| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`window_days`** | Number of **prior** days (excluding today) used to calculate the baseline average `p95_ms`. | **Establishes "normal" recent behavior.** Excluding today is critical: if today is a massive spike, including today in the baseline would pull the average up and hide the spike! Requiring a full window prevents premature alerts on day 1 or 2. |
| **`increase_pct`** | Minimum percentage jump above the baseline mean (`>= increase_pct%`) required to trigger. | **Catches relative regressions.** Even if an endpoint is still below its hard SLA (`max_ms`), a sudden +25% jump often signals a bad code deploy or database query regression before users complain. |
| **`min_baseline_ms`** | Minimum baseline mean (in ms) required for the rule to be eligible to fire. | **Prevents false alarms on ultra-fast endpoints.** If an endpoint normally takes `10ms` and jumps to `15ms`, that is a `+50%` spike—but `15ms` is still blazingly fast and not worth waking someone up over. |

#### C. `error_budget_burn`
```json
{"id": "3", "endpoint": "/v1/payments", "type": "error_budget_burn", "window_days": 7, "max_avg_error_rate": 0.015}
```
| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`window_days`** | Number of trailing days (**inclusive of today**) over which `error_rate` is averaged. | **Tracks sustained reliability.** Unlike `pct_spike`, this includes today because you want to know the current rolling error rate *including* today's failures. |
| **`max_avg_error_rate`** | Maximum allowed rolling average error rate (e.g., `0.015` = 1.5%). Fires on the first day the average crosses above (`>`) this limit. | **Protects the Error Budget.** In SRE (Site Reliability Engineering), an "error budget" is the acceptable amount of failure over a period. Crossing this rolling average means you are burning through your reliability budget too fast and need to pause risky releases or investigate. |

#### D. `p95_volatility`
```json
{"id": "4", "endpoint": "/v1/orders", "type": "p95_volatility", "window_days": 4, "max_range_ms": 120}
```
| Term | What It Means | Why It Is Important |
| :--- | :--- | :--- |
| **`window_days`** | Number of trailing days (**inclusive of today**) over which latency spread is measured. | **Captures recent instability.** Looks at a full window of `N` consecutive days ending today. |
| **`max_range_ms`** | Maximum allowed difference between the slowest and fastest day in the window: `max(p95_ms) - min(p95_ms) > max_range_ms`. | **Detects erratic/jittery performance.** An endpoint bouncing between `180ms` and `350ms` might still have an acceptable average, but a `170ms` swing indicates unstable infrastructure (e.g., noisy neighbors, autoscaling thrash, or intermittent cache misses). |

---

## 3. Output (`stdout`)

The tool prints **one line per alert** to standard output, sorted by **`date` ascending**, then **rule `id`**. If no rules fire on a day, **nothing is printed** for that day.

```text
2026-09-03 1 /v1/payments sla_breach > 300ms (2d)
2026-09-06 2 /v1/orders pct_spike >= 25% (5d)
2026-09-07 3 /v1/payments error_budget_burn > 0.015 (7d)
2026-09-09 4 /v1/orders p95_volatility > 120ms (4d)
```

### Anatomy of Every Output Line

Each line has **4 space-separated parts**:

`<date> <id> <endpoint> <rule_summary>`

1. **`<date>`** (e.g., `2026-09-03`): The exact day the alert fired. Important for correlating incidents with deployments or traffic events.
2. **`<id>`** (e.g., `1`): Which rule from `rules.json` fired. Important when one endpoint has multiple rules.
3. **`<endpoint>`** (e.g., `/v1/payments`): Which API service is affected. Important for routing the alert to the right team.
4. **`<rule_summary>`**: Human- and machine-readable summary of *why* it fired and the rule parameters:
   - `sla_breach > <max_ms>ms (<consecutive_days>d)` — e.g., `sla_breach > 300ms (2d)`
   - `pct_spike >= <increase_pct>% (<window_days>d)` — e.g., `pct_spike >= 25% (5d)`
   - `error_budget_burn > <max_avg_error_rate> (<window_days>d)` — e.g., `error_budget_burn > 0.015 (7d)`
   - `p95_volatility > <max_range_ms>ms (<window_days>d)` — e.g., `p95_volatility > 120ms (4d)`

### Why Output Ordering & Silence Matter
- **Sorted by `date`, then `id`:** Makes the output **deterministic**—running the tool twice on the same inputs (even if CSV rows are shuffled) always produces the exact same output, which is essential for automated grading and diff-based testing.
- **Printing nothing on quiet days:** Keeps output clean and **pipe-friendly** (`node alerts.js ... | wc -l` gives the exact alert count, and empty output means zero incidents).
