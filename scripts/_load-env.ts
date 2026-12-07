import { existsSync } from "node:fs";

/**
 * Environment for CLI scripts (migrate, seed, create-super-admin, db:check).
 *  - ENV_FILE=/etc/lms/lms.env npm run migrate  → reads that file (the server's env on the Droplet)
 *  - otherwise .env.local, else .env (development)
 * Variables already set in the shell always win over the file.
 */
const explicit = process.env.ENV_FILE;
if (explicit) {
  if (!existsSync(explicit)) {
    console.error(`ENV_FILE not found: ${explicit}`);
    process.exit(1);
  }
  process.loadEnvFile(explicit);
} else {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
      break;
    }
  }
}
