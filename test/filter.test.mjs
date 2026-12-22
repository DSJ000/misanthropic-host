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
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import express from "express";
import misanthropic from "misanthropic";

async function listen(t, handler) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("plain Node: declared crawlers cannot reach content, but can read robots.txt", async t => {
  const protect = misanthropic({ autoUpdate: false });
  const calls = [];
  const base = await listen(t, (req, res) => protect(req, res, () => {
    calls.push(req.url);
    res.end("original");
  }));
  for (const agent of ["ClaudeBot/1.0", "Mozilla (Claude-SearchBot)", "claude-user"]) {
    const headers = { "User-Agent": agent };
    for (const method of ["GET", "HEAD", "POST"]) {
      const response = await fetch(base + "/robots.txt/other", { method, headers });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(await response.text(), "");
    }
    assert.equal((await fetch(base + "/robots.txt?v=1", { headers })).status, 200);
  }
  const normal = await fetch(base, { headers: {
    "User-Agent": "NotClaudeBot", "X-Forwarded-For": "216.73.216.1",
  } });
  assert.equal(await normal.text(), "original");
  assert.deepEqual(calls, ["/robots.txt?v=1", "/robots.txt?v=1", "/robots.txt?v=1", "/"]);
});

test("Express: honors trust proxy, range edges, mapped addresses and IP-only mode", async t => {
  const app = express();
  app.use(misanthropic({ autoUpdate: false, userAgents: false }));
  app.use((_req, res) => res.send("ok"));
  const base = await listen(t, app);
  const status = async ip => (await fetch(base, {
    headers: { "X-Forwarded-For": ip, "User-Agent": "ClaudeBot" },
  })).status;
  assert.equal(await status("216.73.216.1"), 200);
  app.set("trust proxy", "loopback");
  for (const ip of ["216.73.216.0", "216.73.219.255", "::ffff:216.73.217.1", "34.162.230.222"]) {
    assert.equal(await status(ip), 403);
  }
  for (const ip of ["216.73.215.255", "216.73.220.0", "34.162.230.223", "::1", "invalid"]) {
    assert.equal(await status(ip), 200);
  }
});

test("refresh never delays requests or replaces working ranges with a broken or stale feed", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const warn = t.mock.method(console, "warn", () => {});
  const feed = {
    creationTime: "2027-01-01T00:00:00Z",
    prefixes: [{ ipv6Prefix: "2001:db8::/32" }],
  };
  const responses = [feed, { ...feed, prefixes: [{ ipv4Prefix: "0.0.0.0/0" }] },
    { ...feed, creationTime: "2020-01-01", prefixes: [{ ipv4Prefix: "192.0.2.0/24" }] }];
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json(responses.shift()));
  const protect = misanthropic();
  function status(ip) {
    let code;
    protect({ ip, method: "GET", url: "/", headers: {} },
      { writeHead(n) { code = n; }, end() {} }, () => { code = 200; });
    return code;
  }
  assert.equal(status("216.73.216.1"), 403);
  await setImmediate();
  assert.equal(status("2001:db8::1"), 403);
  assert.equal(fetchMock.mock.callCount(), 1);
  for (const minutes of [360, 15]) {
    t.mock.timers.tick(minutes * 60000);
    assert.equal(status("2001:db8::1"), 403);
    await setImmediate();
    assert.equal(status("2001:db8::1"), 403);
    assert.equal(status("192.0.2.1"), 200);
  }
  assert.equal(warn.mock.callCount(), 2);
});
