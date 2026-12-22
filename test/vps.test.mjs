/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

import { test } from "node:test";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createVpsServer } = require("../vps/server.js");

async function startVps(t, overrides = {}) {
  const dataDir = overrides.dataDir ?? mkdtempSync(join(tmpdir(), "misanthropic-vps-"));
  const server = createVpsServer({
    host: "127.0.0.1",
    port: 0,
    mode: "tarpit",
    log: false,
    autoUpdate: false,
    drip: false,
    tarpitSecret: "test",
    secret: "",
    ...overrides,
    dataDir,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    if (!overrides.dataDir) rmSync(dataDir, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("VPS health check is open", async (t) => {
  const base = await startVps(t, { secret: "proxy-secret" });
  const res = await fetch(base + "/healthz");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "ok");
});

test("VPS tarpits Claude crawlers and keeps the forwarded host", async (t) => {
  const base = await startVps(t);
  const human = await fetch(base + "/", { headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(human.status, 404);
  await human.text();

  const gate = await fetch(base + "/notes/vps", {
    headers: {
      "user-agent": "ClaudeBot/1.0",
      "x-forwarded-host": "example.com",
      "x-forwarded-for": "203.0.113.10",
    },
  });
  assert.equal(gate.status, 403);
  assert.equal(gate.headers.get("x-misanthropic-stage"), "pow");
  await gate.text();

  const sitemap = await fetch(base + "/sitemap.xml", {
    headers: {
      "user-agent": "ClaudeBot/1.0",
      "x-forwarded-host": "example.com",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(sitemap.status, 200);
  const xml = await sitemap.text();
  assert.match(xml, /<loc>https:\/\/example\.com\//);
});

test("VPS rejects requests without the proxy secret", async (t) => {
  const base = await startVps(t, { secret: "proxy-secret" });
  const denied = await fetch(base + "/", { headers: { "user-agent": "ClaudeBot/1.0" } });
  assert.equal(denied.status, 401);
  await denied.text();

  const allowed = await fetch(base + "/", {
    headers: {
      "user-agent": "ClaudeBot/1.0",
      "x-misanthropic-proxy": "proxy-secret",
    },
  });
  assert.equal(allowed.status, 403);
  assert.equal(allowed.headers.get("x-misanthropic-stage"), "pow");
  await allowed.text();
});
