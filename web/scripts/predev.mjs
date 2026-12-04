// Runs before `npm run dev`: starts the local database and applies new migrations, when .env.local uses it.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const WEB = resolve(import.meta.dirname, "..");
const envFile = join(WEB, ".env.local");
const env = existsSync(envFile) ? readFileSync(envFile, "utf-8") : "";
const url = process.env.DATABASE_URL ?? env.match(/^\s*DATABASE_URL\s*=\s*(\S+)/m)?.[1] ?? "";
const port = process.env.LOCALDB_PORT ?? "54329";

if (new RegExp(`@(localhost|127\.0\.0\.1):${port}/`).test(url)) {
  if (!existsSync(join(WEB, "..", ".localdb", "data"))) {
    console.error("Local database not set up. Run: npm run db:setup && npm run db:start && npm run db:reset");
    process.exit(1);
  }
  for (const cmd of ["start", "migrate"]) {
    const r = spawnSync(process.execPath, [join(WEB, "scripts", "localdb.mjs"), cmd], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
