import { createServer, type Server } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/r2", () => ({ r2Configured: () => false }));
let client: ReturnType<typeof createClient>;
vi.mock("../lib/server/supabase", () => ({ supabasePublic: () => client, supabaseAdmin: () => client }));

// a stand-in for Supabase's REST API: at most 1000 rows per request, and an error for a column that is not there
const ROWS = Array.from({ length: 1318 }, (_, i) => ({ id: String(i), budget: "5" }));
let migrated = true;
let failure: object | null = null;
let server: Server;
beforeAll(async () => {
  server = createServer((req, res) => {
    const q = new URL(req.url!, "http://x").searchParams;
    const error = failure ?? (!migrated && q.get("select")!.includes("province")
      ? { code: "42703", message: "column activities.province does not exist" } : null);
    res.writeHead(error ? 400 : 200, { "Content-Type": "application/json" });
    const from = Number(q.get("offset") ?? 0);
    res.end(JSON.stringify(error ?? ROWS.slice(from, from + Math.min(1000, Number(q.get("limit") ?? 1000)))));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  client = createClient(`http://127.0.0.1:${(server.address() as { port: number }).port}`, "key", { auth: { persistSession: false } });
});
afterAll(() => { server.close(); });
beforeEach(() => { migrated = true; failure = null; });

const list = async () => (await import("../lib/server/repo/supabase")).supabaseRepo.listActivities();

it("reads every intervention past the 1000-row limit", async () => {
  const got = await list();
  expect(new Set(got.map((a) => a.id)).size).toBe(1318);
  expect(got[0].budget).toBe(5);
});

it("still lists the interventions when migration 0010 has not been run", async () => {
  migrated = false;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await list()).toHaveLength(1318);
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

it("does not hide other errors", async () => {
  failure = { code: "42501", message: "permission denied" };
  await expect(list()).rejects.toMatchObject({ code: "42501" });
});
