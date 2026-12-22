/**
 * Hosted portal, accounts, and persisted global stats.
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

function cookieHeader(res) {
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const session = cookies.find((value) => value.startsWith("mh_session="));
  assert.ok(session, "expected a session cookie");
  assert.match(session, /HttpOnly/i);
  return session.split(";")[0];
}

async function signup(base, username = "portaluser", password = "correct-horse") {
  const res = await fetch(base + "/signup", {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0" },
    body: new URLSearchParams({ username, password, confirm: password }),
  });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/portal");
  return cookieHeader(res);
}

test("person can sign up, log in, and view global stats", async (t) => {
  const { base } = await startVps(t);

  const health = await fetch(base + "/healthz");
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok");

  const gate = await fetch(base + "/portal", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(gate.status, 403);
  assert.equal(gate.headers.get("x-misanthropic-stage"), "pow");
  await gate.text();

  const anon = await fetch(base + "/portal", { redirect: "manual", headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(anon.status, 303);
  assert.equal(anon.headers.get("location"), "/login");

  const cookie = await signup(base);
  const portal = await fetch(base + "/portal", { headers: { cookie, "user-agent": "Mozilla/5.0" } });
  assert.equal(portal.status, 200);
  const html = await portal.text();
  assert.match(html, /Global tarpit statistics/);
  assert.match(html, /Crawlers stopped at gate/);
  assert.match(html, /Proof-of-work solves/);
  assert.match(html, /Last 24 hours/);
  assert.match(html, /Last 30 days/);
  assert.match(html, /Crawler user agents/);

  const stats = await fetch(base + "/portal/stats.json", { headers: { cookie, "user-agent": "Mozilla/5.0" } });
  assert.equal(stats.status, 200);
  const body = await stats.json();
  assert.ok(body.gate >= 1);
  assert.ok(body.derived.crawlersStopped >= 1);
  assert.ok(Array.isArray(body.hourly));
  assert.ok(Array.isArray(body.daily));

  const hidden = await fetch(base + "/_misanthropic/stats", { headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(hidden.status, 401);
  await hidden.text();
});

test("login, logout, and rejected bad passwords", async (t) => {
  const { base } = await startVps(t);
  await signup(base, "loginuser", "correct-horse");

  const bad = await fetch(base + "/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0" },
    body: new URLSearchParams({ username: "loginuser", password: "wrong-password" }),
  });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Invalid username or password/);

  const login = await fetch(base + "/login", {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0" },
    body: new URLSearchParams({ username: "loginuser", password: "correct-horse" }),
  });
  assert.equal(login.status, 303);
  const cookie = cookieHeader(login);

  const portal = await fetch(base + "/portal", { headers: { cookie, "user-agent": "Mozilla/5.0" } });
  const html = await portal.text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(csrf);

  const logout = await fetch(base + "/logout", {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": "Mozilla/5.0",
    },
    body: new URLSearchParams({ csrf: csrf[1] }),
  });
  assert.equal(logout.status, 303);

  const again = await fetch(base + "/portal", { redirect: "manual", headers: { cookie, "user-agent": "Mozilla/5.0" } });
  assert.equal(again.status, 303);
  assert.equal(again.headers.get("location"), "/login");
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
  const cookie = await signup(second.base, "persistuser", "correct-horse");
  const stats = await (await fetch(second.base + "/portal/stats.json", {
    headers: { cookie, "user-agent": "Mozilla/5.0" },
  })).json();
  assert.ok(stats.gate >= 1, "gate count survived restart");

  const again = await fetch(second.base + "/notes/persist-2", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(again.status, 403);
  await again.text();
  const later = await (await fetch(second.base + "/portal/stats.json", {
    headers: { cookie, "user-agent": "Mozilla/5.0" },
  })).json();
  assert.ok(later.gate >= stats.gate + 1, "stats keep accumulating after restart");
});

test("PROXY_SECRET still protects tarpit paths while people can open the portal", async (t) => {
  const { base } = await startVps(t, { secret: "proxy-secret" });

  const denied = await fetch(base + "/", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(denied.status, 401);
  await denied.text();

  const login = await fetch(base + "/login", { headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Log in/);

  const crawlerLogin = await fetch(base + "/login", {
    headers: {
      "user-agent": "ClaudeBot/1.0",
      "x-misanthropic-proxy": "proxy-secret",
    },
  });
  assert.equal(crawlerLogin.status, 403);
  assert.equal(crawlerLogin.headers.get("x-misanthropic-stage"), "pow");
  await crawlerLogin.text();
});

test("login brute-force protection locks after repeated failures", async (t) => {
  const { base } = await startVps(t);
  await signup(base, "lockuser", "correct-horse");

  for (let i = 0; i < 5; i++) {
    const res = await fetch(base + "/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0" },
      body: new URLSearchParams({ username: "lockuser", password: "wrong-password" }),
    });
    assert.equal(res.status, 400);
    await res.text();
  }

  const locked = await fetch(base + "/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0" },
    body: new URLSearchParams({ username: "lockuser", password: "correct-horse" }),
  });
  assert.equal(locked.status, 400);
  assert.match(await locked.text(), /Too many failed attempts/);
});

test("passwords are stored as salted scrypt hashes", async (t) => {
  const { base, dataDir } = await startVps(t, { keepData: true });
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  await signup(base, "hashuser", "correct-horse");
  const users = JSON.parse(readFileSync(join(dataDir, "users.json"), "utf8"));
  const stored = users.users.hashuser.passwordHash;
  assert.match(stored, /^scrypt\$32768\$8\$1\$/);
  assert.equal(stored.includes("correct-horse"), false);
});
