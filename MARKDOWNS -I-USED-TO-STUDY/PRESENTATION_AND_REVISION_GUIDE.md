# Presentation Script & Interview Revision Guide

Use this guide to deliver your **6-minute presentation** smoothly using [API_Latency_SLA_Monitor.pptx](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/API_Latency_SLA_Monitor.pptx) and handle the **6-minute live Q&A** with confidence.

> **Golden Rule from the Assessment Brief:**  
> *"A polished tool you cannot explain scores below a rough one you understand completely."*

---

## 1. 6-Minute Presentation Plan (Slide-by-Slide)

### Slide 1 — Title (~20 seconds)
- **What to say:**  
  *"Good morning/afternoon. I'm **Aadarsh Verma**, Roll No. **2410990001**, **Group 1**. Today I'm presenting my **API Latency SLA Monitor**—a zero-dependency Node.js CLI tool that reads daily API latency and error-rate telemetry, evaluates four SLA degradation rules, and outputs sorted alerts."*

### Slide 2 — What Is an SLA & Why Build This? (~45 seconds)
- **What to say:**  
  *"An **SLA** (Service Level Agreement) is the reliability and latency promise we make to users—for example, keeping payments latency under 300ms.  
  We monitor **`p95_ms`** (95th percentile latency) instead of the average because averages hide tail slowness—if 5% of users wait 5 seconds, the mean can still look fine. And we track **`error_rate`** as a fraction (`0.004` = 0.4%) so thresholds stay fair regardless of traffic volume.  
  The tool takes out-of-order daily CSV telemetry and JSON rules, and prints only actionable alerts while filtering out single-day blips."*

### Slide 3 — The 4 Monitoring Rules (~60 seconds)
- **What to say (hit the key distinction for each rule):**
  1. **`sla_breach`:** *"Fires when `p95_ms > max_ms` for `consecutive_days` in a row, only if not already in breach the prior day, and after `cooldown_days` have passed."*
  2. **`pct_spike`:** *"Compares today's latency against the trailing `window_days` mean **excluding today**—so today's spike doesn't inflate its own baseline. Guarded by `min_baseline_ms` so fast 10ms endpoints don't trigger false alarms."*
  3. **`error_budget_burn`:** *"Looks at the trailing `window_days` mean of `error_rate` **inclusive of today**, and fires on the first day it crosses above `max_avg_error_rate`."*
  4. **`p95_volatility`:** *"Measures `max(p95_ms) - min(p95_ms)` over the trailing `window_days` **inclusive of today**, firing on the first day jitter exceeds `max_range_ms`."*
- **Key closing line:** *"All three windowed rules require a full window of consecutive calendar days before they are defined."*

### Slide 4 — Architecture & Tech Stack (~50 seconds)
- **What to say:**  
  *"I built this in **plain Node.js with zero external dependencies** so it runs from a clean download with one command (`node alerts.js ...`) and no `npm install`.  
  I separated the code into two files: [alerts.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/alerts.js) handles CLI arguments, file reading, and printing; [evaluator.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/evaluator.js) holds pure functions for CSV parsing, UTC date math, the 4 independent rule evaluators, and sorting output by `date` then `id`. Keeping logic pure in `evaluator.js` makes unit testing fast and clean."*

### Slide 5 — How We Verified It (16 Tests & Edge Cases) (~60 seconds)
- **What to say:**  
  *"I wrote **16 automated tests** in [alerts.test.js](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/alerts.test.js) using Node's built-in `node --test` runner. Beyond the 4 happy paths, I specifically tested real-world failure cases:*
  - *Empty CSVs, Windows `\r\n` line endings, and out-of-order dates.*
  - *Missing-day gaps—using `Date.UTC` calendar-day math so a skipped day breaks streaks and incomplete windows.*
  - *Rejecting duplicate `(endpoint, date)` rows and invalid dates like `2026-02-30`.*
  - *Exact threshold boundaries (`>` vs `>=`) using a `1e-12` epsilon for JavaScript floating-point precision.*
  - *Cooldown overlapping an ongoing breach, unknown endpoints, and invalid JSON configs."*

### Slide 6 — What the AI Got Wrong & How I Fixed It (~65 seconds)
- **What to say (this is a mandatory grading point!):**  
  *"When generating `sample_telemetry.csv` to reproduce the 4-line output from the brief, the AI dropped `/v1/orders` back to `240ms` on Sept 7–8 and then jumped to `370ms` on Sept 9. When I ran the tool, it printed **5 alerts instead of 4**—`pct_spike` fired a second time on Sept 9 because `370` was `+46.8%` above the 5-day baseline of `252ms`.  
  I traced the math by hand and confirmed `evaluator.js` was actually working correctly (re-arming after recovery is valid). The bug was in the sample test data creating a second upward spike. I updated Sept 7–9 to `290, 280, 170` so `p95_volatility` triggers (`300 - 170 = 130 > 120`) without a second `pct_spike`, and added explicit recovery and boundary tests to verify the code independently."*

### Slide 7 — Live Demo & Wrap-Up (~60 seconds)
- **What to do & say:**  
  Run the two commands live in your terminal if asked:
  ```bash
  node alerts.js sample_telemetry.csv sample_rules.json
  node --test
  ```
  *"That produces the exact 4 sorted alerts and passes all 16 tests. I'm ready for your questions and to run the tool on your telemetry file."*

---

## 2. 6-Minute Q&A Cheat Sheet (Likely Interviewer Questions)

| Question | Crisp, Accurate Answer |
| :--- | :--- |
| **Why Node.js instead of Python?** | I already know JavaScript well, so I can explain every line in Q&A, and Node 18+ has built-in `fs` and `node:test`—so it runs from a clean download with zero `npm install`. |
| **Why `Date.UTC()` instead of `new Date(str)`?** | Local `Date` objects can shift by ±1 hour during Daylight Saving Time, and JS silently rolls invalid dates like `2026-02-30` into March. `parseIsoDateUtc` checks the UTC year/month/day to reject invalid dates and guarantees exact 24h day counts. |
| **What happens if a day is missing in the CSV?** | `daysBetween(prevDate, currDate)` detects the gap (`!== 1`). For `sla_breach`, it resets the consecutive streak. For windowed rules, `hasFullWindow` checks that the calendar span equals `window_days` (or `window_days - 1`), so incomplete windows stay undefined. |
| **Why does `pct_spike` exclude today while `error_budget_burn` and `p95_volatility` include today?** | In `pct_spike`, you compare today against a "normal" historical baseline; if today's huge spike were inside the baseline, it would mask itself. For `error_budget_burn` and `p95_volatility`, you want the current rolling state *including* today. |
| **How do you prevent `sla_breach` from firing every day of a 5-day outage?** | I track `inBreach` (whether it was already in breach yesterday). It only fires when `nowInBreach && !inBreach && cooldownElapsed`, and `inBreach` only resets when `p95_ms <= max_ms` or there is a date gap. |
| **What if cooldown expires *while* the endpoint is still in breach?** | It will **not** fire on that day because `inBreach` is still `true` (*"not already in breach the prior day"*). It must recover first and start a new breach after cooldown. (Covered by Test #12 in `alerts.test.js`.) |
| **Why `EPSILON = 1e-12`?** | IEEE 754 floating-point math can turn exact values like `(0.015 * 7) / 7` into `0.015000000000000002`. `EPSILON` prevents exact boundary values from falsely triggering `>` or missing `>=`. |
| **How does `node --test` work?** | Node's native test runner discovers `*.test.js`, runs each `test()` block, uses `node:assert/strict` (`deepEqual`, `throws`), and uses `execFileSync` for 2 end-to-end CLI process tests. |
| **What would you improve if you had more time?** | 1) Stream large CSVs line-by-line with `readline` instead of `readFileSync`. 2) Support quoted CSV fields if endpoint names ever contained commas. 3) Make duplicate-row policy (error vs last-write-wins) configurable via a flag. |

---

## 3. Quick Revision Map (Where to Look)

- **Code & Line-by-Line Logic:** [CODE_WALKTHROUGH.md](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/CODE_WALKTHROUGH.md)
- **Every Input & Output Term:** [INPUTS_AND_OUTPUTS.md](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/INPUTS_AND_OUTPUTS.md)
- **All 16 Test Cases Explained:** [TEST_CASES.md](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/TEST_CASES.md)
- **Step-by-Step Build Decisions:** [DEVELOPMENT_LOG.md](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/DEVELOPMENT_LOG.md)
- **Submission README (1-pager):** [README.md](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/README.md)

---

## 4. Pre-Submission Checklist (Before 14:00)

1. Run `node --test` and confirm **16/16 pass**.
2. Run `node alerts.js sample_telemetry.csv sample_rules.json` and confirm the **4 expected lines**.
3. If submitting as a zip or repo, test running those two commands from a **freshly extracted/cloned folder** to verify the clean-download requirement.
4. Open [API_Latency_SLA_Monitor.pptx](file:///c:/Users/hp/OneDrive/Desktop/Projects/SLA-Monitor_WissenTech/API_Latency_SLA_Monitor.pptx) once on your laptop to verify all 7 slides render cleanly.
