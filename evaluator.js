'use strict';

const EPSILON = 1e-12;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Parses an ISO date string (YYYY-MM-DD) into UTC midnight milliseconds.
 * Throws if the format or calendar date is invalid.
 */
function parseIsoDateUtc(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date format "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${dateStr}".`);
  }
  return ms;
}

/**
 * Returns the whole number of calendar days from dateA to dateB.
 */
function daysBetween(dateA, dateB) {
  return Math.round((parseIsoDateUtc(dateB) - parseIsoDateUtc(dateA)) / MS_PER_DAY);
}

/**
 * Parses telemetry CSV text into a Map<endpoint, Array<{date, endpoint, p95_ms, error_rate}>>
 * sorted chronologically per endpoint.
 */
function parseTelemetry(csvText) {
  const lines = csvText
    .split(/\r?\n/) // Handles both windows and unix line endings
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return new Map();
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const dateIdx = headers.indexOf('date');
  const endpointIdx = headers.indexOf('endpoint');
  const p95Idx = headers.indexOf('p95_ms');
  const errorIdx = headers.indexOf('error_rate');

  if (dateIdx === -1 || endpointIdx === -1 || p95Idx === -1 || errorIdx === -1) {
    throw new Error(
      'Telemetry CSV must contain header columns: date,endpoint,p95_ms,error_rate'
    );
  }

  const byEndpoint = new Map();
  const seenKeys = new Set();

  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim());
    if (parts.length !== headers.length) {
      throw new Error(`Malformed CSV row at line ${i + 1}: "${lines[i]}"`);
    }

    const date = parts[dateIdx];
    const endpoint = parts[endpointIdx];
    const p95_ms = Number(parts[p95Idx]);
    const error_rate = Number(parts[errorIdx]);

    parseIsoDateUtc(date);
    if (!endpoint) {
      throw new Error(`Missing endpoint at line ${i + 1}`);
    }
    if (!Number.isFinite(p95_ms) || p95_ms < 0) {
      throw new Error(`Invalid p95_ms "${parts[p95Idx]}" at line ${i + 1}`);
    }
    if (!Number.isFinite(error_rate) || error_rate < 0 || error_rate > 1) {
      throw new Error(`Invalid error_rate "${parts[errorIdx]}" at line ${i + 1}`);
    }

    const dedupKey = `${endpoint}::${date}`;
    if (seenKeys.has(dedupKey)) {
      throw new Error(`Duplicate telemetry entry for ${endpoint} on ${date}`);
    }
    seenKeys.add(dedupKey);

    if (!byEndpoint.has(endpoint)) {
      byEndpoint.set(endpoint, []);
    }
    byEndpoint.get(endpoint).push({ date, endpoint, p95_ms, error_rate });
  }

  for (const records of byEndpoint.values()) {
    records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  return byEndpoint;
}

/**
 * Evaluates an sla_breach rule on sorted daily records for one endpoint.
 */
function evalSlaBreach(records, rule) {
  const alerts = [];
  let streak = 0;
  let inBreach = false;
  let prevDate = null;
  let lastFiredDate = null;

  for (const rec of records) {
    const isConsecutiveDay = prevDate !== null && daysBetween(prevDate, rec.date) === 1;
    if (!isConsecutiveDay) {
      streak = 0;
      inBreach = false;
    }

    if (rec.p95_ms > rule.max_ms) {
      streak += 1;
      const nowInBreach = streak >= rule.consecutive_days;
      const cooldownElapsed =
        lastFiredDate === null || daysBetween(lastFiredDate, rec.date) >= rule.cooldown_days;

      if (nowInBreach && !inBreach && cooldownElapsed) {
        alerts.push({
          date: rec.date,
          id: String(rule.id),
          endpoint: rule.endpoint,
          message: `sla_breach > ${rule.max_ms}ms (${rule.consecutive_days}d)`,
        });
        lastFiredDate = rec.date;
      }

      inBreach = nowInBreach;
    } else {
      streak = 0;
      inBreach = false;
    }

    prevDate = rec.date;
  }

  return alerts;
}

/**
 * Evaluates a pct_spike rule (trailing window_days excluding today).
 */
function evalPctSpike(records, rule) {
  const alerts = [];
  const w = rule.window_days;
  let wasTriggered = false;

  for (let i = 0; i < records.length; i++) {
    const hasFullWindow =
      i >= w && daysBetween(records[i - w].date, records[i].date) === w;

    if (!hasFullWindow) {
      wasTriggered = false;
      continue;
    }

    let sum = 0;
    for (let j = i - w; j < i; j++) {
      sum += records[j].p95_ms;
    }
    const baselineMean = sum / w;
    const threshold = baselineMean * (1 + rule.increase_pct / 100);
    const isTriggered =
      baselineMean >= rule.min_baseline_ms - EPSILON &&
      records[i].p95_ms >= threshold - EPSILON;

    if (isTriggered && !wasTriggered) {
      alerts.push({
        date: records[i].date,
        id: String(rule.id),
        endpoint: rule.endpoint,
        message: `pct_spike >= ${rule.increase_pct}% (${w}d)`,
      });
    }

    wasTriggered = isTriggered;
  }

  return alerts;
}

/**
 * Evaluates an error_budget_burn rule (trailing window_days inclusive of today).
 */
function evalErrorBudgetBurn(records, rule) {
  const alerts = [];
  const w = rule.window_days;
  let wasTriggered = false;

  for (let i = 0; i < records.length; i++) {
    const hasFullWindow =
      i >= w - 1 && daysBetween(records[i - w + 1].date, records[i].date) === w - 1;

    if (!hasFullWindow) {
      wasTriggered = false;
      continue;
    }

    let sum = 0;
    for (let j = i - w + 1; j <= i; j++) {
      sum += records[j].error_rate;
    }
    const avgErrorRate = sum / w;
    const isTriggered = avgErrorRate > rule.max_avg_error_rate + EPSILON;

    if (isTriggered && !wasTriggered) {
      alerts.push({
        date: records[i].date,
        id: String(rule.id),
        endpoint: rule.endpoint,
        message: `error_budget_burn > ${rule.max_avg_error_rate} (${w}d)`,
      });
    }

    wasTriggered = isTriggered;
  }

  return alerts;
}

/**
 * Evaluates a p95_volatility rule (trailing window_days inclusive of today).
 */
function evalP95Volatility(records, rule) {
  const alerts = [];
  const w = rule.window_days;
  let wasTriggered = false;

  for (let i = 0; i < records.length; i++) {
    const hasFullWindow =
      i >= w - 1 && daysBetween(records[i - w + 1].date, records[i].date) === w - 1;

    if (!hasFullWindow) {
      wasTriggered = false;
      continue;
    }

    let minP95 = Infinity;
    let maxP95 = -Infinity;
    for (let j = i - w + 1; j <= i; j++) {
      if (records[j].p95_ms < minP95) minP95 = records[j].p95_ms;
      if (records[j].p95_ms > maxP95) maxP95 = records[j].p95_ms;
    }
    const range = maxP95 - minP95;
    const isTriggered = range > rule.max_range_ms + EPSILON;

    if (isTriggered && !wasTriggered) {
      alerts.push({
        date: records[i].date,
        id: String(rule.id),
        endpoint: rule.endpoint,
        message: `p95_volatility > ${rule.max_range_ms}ms (${w}d)`,
      });
    }

    wasTriggered = isTriggered;
  }

  return alerts;
}

const RULE_EVALUATORS = {
  sla_breach: evalSlaBreach,
  pct_spike: evalPctSpike,
  error_budget_burn: evalErrorBudgetBurn,
  p95_volatility: evalP95Volatility,
};

/**
 * Evaluates all rules against parsed telemetry and returns sorted alert objects.
 */
function evaluateRules(telemetryByEndpoint, rules) {
  if (!Array.isArray(rules)) {
    throw new Error('Rules file must contain a JSON array.');
  }

  const alerts = [];

  for (const rule of rules) {
    const evaluator = RULE_EVALUATORS[rule.type];
    if (!evaluator) {
      throw new Error(`Unknown rule type "${rule.type}" for rule id "${rule.id}".`);
    }

    const records = telemetryByEndpoint.get(rule.endpoint);
    if (!records || records.length === 0) {
      continue;
    }

    alerts.push(...evaluator(records, rule));
  }

  alerts.sort((a, b) => {
    if (a.date !== b.date) {
      return a.date < b.date ? -1 : 1;
    }
    return a.id.localeCompare(b.id, undefined, { numeric: true });
  });

  return alerts;
}

/**
 * Formats an alert object into the required single-line output string.
 */
function formatAlert(alert) {
  return `${alert.date} ${alert.id} ${alert.endpoint} ${alert.message}`;
}

module.exports = {
  parseTelemetry,
  evaluateRules,
  formatAlert,
  daysBetween,
};
