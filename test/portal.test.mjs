/**
 * Hosted public statistics portal and persisted global stats.
 */

import { test } from "node:test";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createVpsServer } = require("../vps/server.js");

function tempDir() {
  return mkdtempSync(join(tmpdir(), "misanthropic-portal-"));
}

async function startVps(t, overrides = {}) {
  const dataDir = overrides.dataDir ?? tempDir();
  const server = createVpsServer({
    host: "127.0.0.1",
    port: 0,
    mode: "tarpit",
    log: false,
    autoUpdate: false,
    drip: false,
    tarpitSecret: "test",
    secret: "",
    sessionSecret: "portal-test-session-secret",
    ...overrides,
    dataDir,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (!overrides.keepData) rmSync(dataDir, { recursive: true, force: true });
  });
  return { base: `http://127.0.0.1:${server.address().port}`, server, dataDir };
}

test("logged-out visitors can view global stats without signing up", async (t) => {
  const { base } = await startVps(t);
  const ua = { "user-agent": "Mozilla/5.0" };

  const health = await fetch(base + "/healthz");
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok");

  const gate = await fetch(base + "/portal", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(gate.status, 403);
  assert.equal(gate.headers.get("x-misanthropic-stage"), "pow");
  await gate.text();

  const portal = await fetch(base + "/portal", { redirect: "manual", headers: ua });
  assert.equal(portal.status, 200);
  const html = await portal.text();
  assert.match(html, /Global tarpit statistics/);
  assert.match(html, /Crawlers stopped at gate/);
  assert.match(html, /Proof-of-work solves/);
  assert.match(html, /Last 24 hours/);
  assert.match(html, /Last 30 days/);
  assert.match(html, /Crawler user agents/);
  assert.doesNotMatch(html, /Sign up|Log in|Signed in as/);

  for (const path of ["/portal/stats.json", "/_misanthropic/stats"]) {
    const stats = await fetch(base + path, { headers: ua });
    assert.equal(stats.status, 200, path);
    const body = await stats.json();
    assert.ok(body.gate >= 1);
    assert.ok(body.derived.crawlersStopped >= 1);
    assert.ok(Array.isArray(body.hourly));
    assert.ok(Array.isArray(body.daily));
  }

  for (const path of ["/signup", "/login", "/logout"]) {
    const res = await fetch(base + path, { redirect: "manual", headers: ua });
    assert.equal(res.status, 303, path);
    assert.equal(res.headers.get("location"), "/portal", path);
  }
});

test("stats persist across a restart and keep accumulating", async (t) => {
  const dataDir = tempDir();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  const first = await startVps(t, { dataDir, keepData: true });
  const gate = await fetch(first.base + "/notes/persist", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(gate.status, 403);
  await gate.text();
  first.server.statsStore.flush();
  await new Promise((resolve) => first.server.close(resolve));

  assert.equal(existsSync(join(dataDir, "stats.json")), true);
  const saved = JSON.parse(readFileSync(join(dataDir, "stats.json"), "utf8"));
  assert.ok(saved.totals.gate >= 1);

  const second = await startVps(t, { dataDir, keepData: true });
  const stats = await (await fetch(second.base + "/portal/stats.json", {
    headers: { "user-agent": "Mozilla/5.0" },
  })).json();
  assert.ok(stats.gate >= 1, "gate count survived restart");

  const again = await fetch(second.base + "/notes/persist-2", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(again.status, 403);
  await again.text();
  const later = await (await fetch(second.base + "/portal/stats.json", {
    headers: { "user-agent": "Mozilla/5.0" },
  })).json();
  assert.ok(later.gate >= stats.gate + 1, "stats keep accumulating after restart");
});

test("PROXY_SECRET still protects tarpit paths while people can open the portal", async (t) => {
  const { base } = await startVps(t, { secret: "proxy-secret" });

  const denied = await fetch(base + "/", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(denied.status, 401);
  await denied.text();

  const portal = await fetch(base + "/portal", { headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(portal.status, 200);
  assert.match(await portal.text(), /Global tarpit statistics/);

  const crawlerLogin = await fetch(base + "/portal", {
    headers: {
      "user-agent": "ClaudeBot/1.0",
      "x-misanthropic-proxy": "proxy-secret",
    },
  });
  assert.equal(crawlerLogin.status, 403);
  assert.equal(crawlerLogin.headers.get("x-misanthropic-stage"), "pow");
  await crawlerLogin.text();
});

