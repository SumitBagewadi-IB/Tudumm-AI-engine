// Tudumm live feed entry: India realtime via 5paisa -> the Worker.
// Usage: npm run live [-- --once | --dry-run]   (config: runner/live.env)
import "./lib/register.ts";

// Static imports load before register.ts runs, so anything that reaches the Worker's extensionless imports is loaded here.
const { IngestDeferred } = await import("./live/push.ts");
const { main } = await import("./live/main.ts");
try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof IngestDeferred) {
    console.error(`⚠ live ingest is quota-paused; waiting until ${new Date(e.retryAt).toISOString()} before restarting`);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, e.retryAt - Date.now())));
    process.exitCode = 0;
  } else {
    console.error(`✖ live feed failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
