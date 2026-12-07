// node scripts/with-env.mjs <env-file> <command> [args…]
// Runs a command with the variables from an env file (Node's own parser, same as --env-file and
// `ENV_FILE=… npm run …`). Needed for `next build`: its worker processes reject --env-file.
// Variables already set in the shell win over the file.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const [file, cmd, ...args] = process.argv.slice(2);
if (!file || !cmd) {
  console.error("usage: node scripts/with-env.mjs <env-file> <command> [args…]");
  process.exit(2);
}
if (!existsSync(file)) {
  console.error(`env file not found: ${file}`);
  process.exit(1);
}
process.loadEnvFile(file);
const res = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
if (res.error) {
  console.error(res.error.message);
  process.exit(1);
}
process.exit(res.status ?? 1);
