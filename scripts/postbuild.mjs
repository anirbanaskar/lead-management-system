// Copies public/ and .next/static into the standalone output so `node .next/standalone/server.js`
// can serve them itself (no separate CDN step on the Droplet).
import { cpSync, existsSync } from "node:fs";

if (!existsSync(".next/standalone")) {
  console.error("postbuild: .next/standalone not found — is output: 'standalone' set?");
  process.exit(1);
}
cpSync("public", ".next/standalone/public", { recursive: true });
cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
console.log("postbuild: copied public/ and .next/static into .next/standalone");
