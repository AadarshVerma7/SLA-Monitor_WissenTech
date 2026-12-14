'use strict';

const fs = require('fs');
const { parseTelemetry, evaluateRules, formatAlert } = require('./evaluator');

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    console.error('Usage: Please provide both the files -> Telemetry.csv & rules.json');
    process.exit(1);
  }

  const [telemetryPath, rulesPath] = args;

  try {
    const csvText = fs.readFileSync(telemetryPath, 'utf8');
    const rulesText = fs.readFileSync(rulesPath, 'utf8');

    const telemetryByEndpoint = parseTelemetry(csvText);
    const rules = JSON.parse(rulesText);
    const alerts = evaluateRules(telemetryByEndpoint, rules);

    for (const alert of alerts) {
      console.log(formatAlert(alert));
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}
