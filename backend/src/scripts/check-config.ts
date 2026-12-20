/** Validates the environment without starting the server: `pnpm --filter backend config:check`. */
try {
  await import("../config.js");
  process.stdout.write("Configuration is valid.\n");
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : "Configuration could not be loaded"}\n`);
  process.exitCode = 1;
}
