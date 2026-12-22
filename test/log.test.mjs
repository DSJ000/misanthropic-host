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
import { createRequire } from "node:module";
import misanthropic from "misanthropic";

const require = createRequire(import.meta.url);
const pow = require("../lib/pow.js");

const UA = "ClaudeBot/1.0";
const SECRET = "test";

async function startServer(t, options) {
  const protect = misanthropic(options);
  const server = createServer((req, res) => protect(req, res, () => res.end("real site")));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("logger stays quiet when disabled", async (t) => {
  const lines = [];
  const base = await startServer(t, {
    autoUpdate: false,
    log: { enabled: false, write: (line) => lines.push(line) },
  });
  const res = await fetch(base + "/", { headers: { "user-agent": UA } });
  assert.equal(res.status, 403);
  await res.text();
  assert.deepEqual(lines, []);
});

test("deny mode logs Claude user-agent hits", async (t) => {
  const lines = [];
  const base = await startServer(t, {
    autoUpdate: false,
    log: { write: (line) => lines.push(line) },
  });
  await (await fetch(base + "/", { headers: { "user-agent": "Mozilla/5.0" } })).text();
  const denied = await fetch(base + "/secret", { headers: { "user-agent": UA } });
  assert.equal(denied.status, 403);
  await denied.text();
  await (await fetch(base + "/robots.txt", { headers: { "user-agent": UA } })).text();

  assert.equal(lines.some((line) => line.includes("Claude hit") && line.includes("stage=deny") && line.includes("/secret")), true);
  assert.equal(lines.some((line) => line.includes("stage=robots") && line.includes("/robots.txt")), true);
  assert.equal(lines.some((line) => line.includes("Mozilla/5.0")), false);
  assert.match(lines.at(-1), /pagesWasted=0/);
  assert.match(lines.at(-1), /timeWasted=/);
});

test("tarpit mode logs wasted pages and time", async (t) => {
  const lines = [];
  const base = await startServer(t, {
    mode: "tarpit",
    autoUpdate: false,
    log: { write: (line) => lines.push(line), summaryEvery: 1 },
    pow: { bits: 12, secret: SECRET, ttlMs: 600000, escalate: false },
    maze: {
      minLinks: 40,
      maxLinks: 50,
      paragraphs: [2, 2],
      wordsPerParagraph: [20, 30],
      junk: { bytes: 2048 },
      sitemap: false,
    },
    drip: false,
  });

  const gate = await fetch(base + "/notes/log", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const payload = pow.verifyChallenge(SECRET, c, { path: "/notes/log", ua: UA });
  const n = pow.solve(payload.s, payload.b);
  await (await fetch(`${base}/notes/log?c=${encodeURIComponent(c)}&n=${encodeURIComponent(n)}`, {
    headers: { "user-agent": UA },
  })).text();

  assert.equal(lines.some((line) => line.includes("stage=gate") && line.includes("/notes/log")), true);
  assert.equal(lines.some((line) => line.includes("stage=maze") && line.includes("/notes/log")), true);
  assert.equal(lines.some((line) => /\?c=/.test(line)), false);
  const totals = lines.filter((line) => line.includes("Claude totals"));
  assert.ok(totals.length >= 2);
  assert.match(totals.at(-1), /pagesWasted=2/);
  assert.match(totals.at(-1), /gate=1/);
  assert.match(totals.at(-1), /maze=1/);
  assert.match(totals.at(-1), /timeWasted=/);

  const stats = await (await fetch(base + "/_misanthropic/stats")).json();
  assert.equal(stats.pagesWasted, 2);
  assert.ok(stats.timeWastedMs >= 0);
});

test("log: true writes Claude hits and log: false disables them", async (t) => {
  const lines = [];
  const write = t.mock.method(console, "log", (line) => lines.push(String(line)));
  const on = await startServer(t, { autoUpdate: false, log: true });
  await (await fetch(on + "/", { headers: { "user-agent": "Claude-User" } })).text();
  assert.equal(write.mock.callCount() >= 1, true);
  assert.equal(lines.some((line) => line.includes("Claude-User")), true);

  const before = lines.length;
  const off = await startServer(t, { autoUpdate: false, log: false });
  await (await fetch(off + "/", { headers: { "user-agent": "Claude-SearchBot" } })).text();
  assert.equal(lines.length, before);
});
