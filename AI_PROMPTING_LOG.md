# AI Prompting Log — API Latency SLA Monitor

This document records the exact, unedited prompts used to build, debug, test, and document the **API Latency SLA Monitor** (covering the core engineering conversation from initial specification analysis through `README.md`).

---

## Prompt 1 — Understanding the Brief & Choosing the Stack
**Exact Prompt:**
> This is a project i need to complete for my hiring proccess (AI is allowed so dont worry), first what i need you to do is that make a markdown file explaining what exactly is the project about all the terms i need to get familier with and what is the requirements according to the pdf file i gave you. Then i need you to make suggestions on the tech stack i shall use and the steps to follow for the development of the project. (I am only familier with node and javascript but any other techstack can be used until and unless i can get familier with it enough to explain it in a presentation).
> Read the pdf file carefully and do the tasks mentioned above

**AI Output & Decision:**
- Produced [PROJECT_GUIDE.md](./PROJECT_GUIDE.md) breaking down all 4 SLA rules, input/output schemas, and terminology (`p95_ms`, `error_rate`, trailing windows, cooldowns).
- Recommended **zero-dependency Node.js (JavaScript)** using built-in `fs` and `node:test` so the tool runs from a clean download with one command and remains 100% explainable in Q&A.

---

## Prompt 2 — Developing the CLI Tool & Development Log
**Exact Prompt:**
> Ok so i got a basic understanding of what the project requires. Now what i need to do is develop this small cli tool for me and also keep on adding the things in a markdown file which i can read and understand each step you took to achieve the goal. First develop the project then we get into creating the test cases and testing and documenting.

**AI Output:**
- Created [evaluator.js](./evaluator.js) (pure CSV parsing, `Date.UTC` calendar math, 4 rule evaluators, sorting) and [alerts.js](./alerts.js) (thin CLI wrapper).
- Created [sample_telemetry.csv](./sample_telemetry.csv), [sample_rules.json](./sample_rules.json), and [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).

---

## Prompt 3 — Deep Dive on Inputs & Outputs
**Exact Prompt:**
> can u also make and mardown explaining the inputs and outputs. I need you to explain every term in input and output and why is it important

**AI Output:**
- Created [INPUTS_AND_OUTPUTS.md](./INPUTS_AND_OUTPUTS.md) documenting every CSV column (`date`, `endpoint`, `p95_ms`, `error_rate`), every JSON rule parameter, and the 4-part `stdout` alert line format.

---

## Prompt 4 — Line-by-Line Code Walkthrough
**Exact Prompt:**
> Create me a markdown where you explain every single line of code and function for this project which i can read and have a clear understanding of what each line does and why

**AI Output:**
- Created [CODE_WALKTHROUGH.md](./CODE_WALKTHROUGH.md) mapping exact line numbers in `alerts.js` (lines 1–34) and `evaluator.js` (lines 1–327) to plain-English explanations.

---

## Prompt 5 — Catching & Fixing the Duplicate `pct_spike` Output
**Exact Prompt (with CLI output screenshot):**
> in the output we are getting pct_spike 2 times which is the exact same reading fix it and tell me how you fixed it

**What Happened & Fix:**
- Running `node alerts.js sample_telemetry.csv sample_rules.json` produced 5 lines instead of 4 because the AI's sample data jumped `/v1/orders` to `370ms` on `2026-09-09` after returning to `240ms` on `09-07..08` (+46.8% over the 5-day mean of `252ms`).
- Verified `evaluator.js` was behaving correctly (re-arming after recovery) and updated [sample_telemetry.csv](./sample_telemetry.csv) (`290, 280, 170` on `09-07..09`) so `p95_volatility` triggers (`130ms > 120ms`) without a second upward spike.

---

## Prompt 6 — Writing Automated Tests & 10 Real-Data Edge Cases
**Exact Prompt:**
> yes get into writting the test cases and edge cases here are some of the test cases i thought of
> 1. Empty CSV file.
> 2. Duplicate dates for the same endpoint.
> 3. Dates supplied in random order.
> 4. Missing days in telemetry.
> 5. Insufficient historical data for a rolling window.
> 6. Exactly equal to the threshold.
> 7. Multiple rules firing on the same day.
> 8. Cooldown overlapping with an ongoing breach.
> 9. An endpoint having no historical records.
> 10. Invalid JSON configuration.

**AI Output:**
- Created [alerts.test.js](./alerts.test.js) with **16 tests** (4 core rule tests, all 10 user-proposed edge cases, plus CRLF/invalid-date and end-to-end CLI tests) and verified `node --test` passed `16 / 16`.

---

## Prompt 7 — Human-Readable Test Case Reference
**Exact Prompt:**
> ok so you made another aleart testing file but we dont want that i want a seperate file for storing the test cases which a person can look at and understand keep this as well and create a respectinge new file

**AI Output:**
- Created [TEST_CASES.md](./TEST_CASES.md) summarizing every test case, scenario, expected result, and rationale.

---

## Prompt 8 — Submission README
**Exact Prompt:**
> Now finally create a clear readme file which is easy to understand on how to run the project after cloning it from my repo

**AI Output:**
- Created [README.md](./README.md) covering prerequisites (Node.js v18+, zero `npm install`), one-command CLI & test execution, AI prompting summary, what the AI got wrong, and what was changed.
