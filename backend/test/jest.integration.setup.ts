// Integration-test harness default: ensures DATABASE_URL is present so
// configuration validation (loadConfig) passes before any test runs.
//
// A real PostgreSQL must be reachable (docker compose up db) for the suites
// to actually connect. This default is only a config placeholder - never a
// real credential - and tests that cannot reach the DB skip gracefully.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://x:x@localhost:5432/x';
}
