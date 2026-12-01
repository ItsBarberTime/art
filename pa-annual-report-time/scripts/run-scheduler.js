// Runs the daily jobs once (reminders, subscriber renewals, optional lead import). Safe to run any time.
const { runAll } = require("../src/scheduler");
runAll().then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(0); })
  .catch((e) => { console.error(e.message); process.exit(1); });
