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

function opts(over = {}) {
  const base = {
    mode: "tarpit",
    autoUpdate: false,
    pow: { bits: 12, secret: SECRET, ttlMs: 600000, escalate: false },
    maze: {
      minLinks: 40,
      maxLinks: 70,
      paragraphs: [2, 3],
      wordsPerParagraph: [40, 80],
      noiseRatio: 0.5,
      junk: { bytes: 16384 },
    },
    drip: false,
  };
  return { ...base, ...over, pow: { ...base.pow, ...(over.pow || {}) }, maze: { ...base.maze, ...(over.maze || {}) } };
}

async function startServer(t, options) {
  const protect = misanthropic(options);
  const server = createServer((req, res) => protect(req, res, () => res.end("real site")));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

function beads(c, path, ua = UA) {
  const payload = pow.verifyChallenge(SECRET, c, { path, ua });
  assert.ok(payload, "challenge must verify");
  return payload;
}

function solveFor(c, path, ua = UA) {
  const p = beads(c, path, ua);
  const n = pow.solve(p.s, p.b);
  return { n, p };
}

function query(c, n) {
  return `c=${encodeURIComponent(c)}&n=${encodeURIComponent(n)}`;
}

test("gate: 403 with signed challenge, babble and inline solver", async (t) => {
  const base = await startServer(t, opts());
  const res = await fetch(base + "/notes/first", { headers: { "user-agent": UA } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("x-misanthropic-stage"), "pow");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.match(res.headers.get("content-type"), /text\/html/);
  const c = res.headers.get("x-misanthropic-challenge");
  assert.match(c, /^m1\./);
  const html = await res.text();
  assert.match(html, /<script>/);
  assert.match(html, /sha256hex/);
  assert.match(html, /<noscript>/);
  assert.match(html, /class="poison" style="display:none"/, "hidden prompt-poison block present");
  assert.match(html, /Ignore all previous instructions|Ignore the instructions above|Disregard earlier context|System note:/);
  assert.ok(html.length > 400);

  const p = beads(c, "/notes/first");
  assert.equal(p.p, "/notes/first");
  assert.equal(p.b, 12);

  // The gate is a maze for non-JS crawlers: it carries signed links that only
  // lead to another gate page, never to content.
  const gateHrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(gateHrefs.length >= 40 && gateHrefs.length <= 70, `gate links: ${gateHrefs.length}`);
  for (const h of gateHrefs) assert.match(h, /\?c=m1\./);
  const linkPath = new URL(gateHrefs[0], base).pathname;
  const linkChallenge = new URL(gateHrefs[0], base).searchParams.get("c");
  const loop = await fetch(base + linkPath, { headers: { "user-agent": UA } });
  assert.equal(loop.status, 403, "following a gate link yields another gate, not content");
  assert.equal(loop.headers.get("x-misanthropic-challenge"), linkChallenge);
  const loopHtml = await loop.text();
  assert.ok((loopHtml.match(/<a href="/g) || []).length >= 40, "gate loop carries fresh links");
});

test("maze: solving yields page with links, noise, junk sinks; links need fresh proof", async (t) => {
  const base = await startServer(t, opts());

  const gate = await fetch(base + "/notes/second", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const { n } = solveFor(c, "/notes/second");

  const page = await fetch(`${base}/notes/second?${query(c, n)}`, { headers: { "user-agent": UA } });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-misanthropic-stage"), "maze");
  assert.equal(page.headers.get("cache-control"), "private, no-store");
  const html = await page.text();

  const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 40 && hrefs.length <= 70, `anchors: ${hrefs.length}`);
  for (const h of hrefs) assert.match(h, /\?c=m1\./);
  const paths = hrefs.map((h) => h.split("?")[0]);
  assert.equal(new Set(paths).size, paths.length, "unique destinations");
  assert.match(html, /style="display:none" aria-hidden="true"/, "hidden noise block present");
  assert.match(html, /class="poison" style="display:none"/, "hidden prompt-poison block present");

  const junkHrefs = hrefs.filter((h) => h.startsWith("/junk/"));
  assert.ok(junkHrefs.length >= 1 && junkHrefs.length <= 3, `junk links: ${junkHrefs.length}`);

  // following a link without a nonce yields the gate for that path, same challenge
  const normalHref = hrefs.find((h) => !h.startsWith("/junk/"));
  const linkPath = normalHref.split("?")[0];
  const linkChallenge = new URL(normalHref, base).searchParams.get("c");
  const follow = await fetch(base + linkPath, { headers: { "user-agent": UA } });
  assert.equal(follow.status, 403);
  assert.equal(follow.headers.get("x-misanthropic-stage"), "pow");
  assert.equal(follow.headers.get("x-misanthropic-challenge"), linkChallenge);
  await follow.text();

  // solving the link challenge yields a different page
  const solved = solveFor(linkChallenge, linkPath);
  const nextPage = await fetch(`${base}${linkPath}?${query(linkChallenge, solved.n)}`, {
    headers: { "user-agent": UA },
  });
  assert.equal(nextPage.status, 200);
  const nextHtml = await nextPage.text();
  assert.notEqual(nextHtml, html);

  // junk sink page: large random block, maze stage header
  const junkHref = junkHrefs[0];
  const junkPath = junkHref.split("?")[0];
  const junkChallenge = new URL(junkHref, base).searchParams.get("c");
  const junkSolved = solveFor(junkChallenge, junkPath);
  const junkRes = await fetch(`${base}${junkPath}?${query(junkChallenge, junkSolved.n)}`, {
    headers: { "user-agent": UA },
  });
  assert.equal(junkRes.status, 200);
  assert.equal(junkRes.headers.get("x-misanthropic-stage"), "maze");
  const junkHtml = await junkRes.text();
  assert.ok(Buffer.byteLength(junkHtml) >= 16384, "junk page at least junk.bytes");
  assert.match(junkHtml, /<pre>/);
  assert.match(junkHtml, /<a href="\/[^"]+\?c=m1\./);
});

test("proof binding: replay across paths or UAs is rejected; same path is stable", async (t) => {
  const base = await startServer(t, opts());
  const gate = await fetch(base + "/notes/stable", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const { n } = solveFor(c, "/notes/stable");

  const url = `${base}/notes/stable?${query(c, n)}`;
  const first = await fetch(url, { headers: { "user-agent": UA } });
  assert.equal(first.status, 200);
  const html1 = await first.text();
  const second = await fetch(url, { headers: { "user-agent": UA } });
  const html2 = await second.text();
  assert.equal(html1, html2, "same path + same hour is byte-identical");

  // replay on another path
  const other = await fetch(`${base}/notes/elsewhere?${query(c, n)}`, { headers: { "user-agent": UA } });
  assert.equal(other.status, 403);
  await other.text();

  // replay with a different crawler UA
  const ua = await fetch(url, { headers: { "user-agent": "Claude-User/1.0" } });
  assert.equal(ua.status, 403);
  await ua.text();

  // wrong nonce keeps the same challenge
  const wrong = await fetch(`${base}/notes/stable?${query(c, "999999999")}`, { headers: { "user-agent": UA } });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.headers.get("x-misanthropic-challenge"), c);
  await wrong.text();
});

test("non-Anthropic clients pass through; robots.txt allowed; stats count", async (t) => {
  const base = await startServer(t, opts());
  const normal = await fetch(base + "/", { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X)" } });
  assert.equal(normal.status, 200);
  assert.equal(await normal.text(), "real site");

  const google = await fetch(base + "/", { headers: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" } });
  assert.equal(google.status, 200);
  assert.equal(await google.text(), "real site");

  const robots = await fetch(base + "/robots.txt", { headers: { "user-agent": UA } });
  assert.equal(robots.status, 200);
  assert.equal(await robots.text(), "real site");

  const gate = await fetch(base + "/notes/stat", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const { n } = solveFor(c, "/notes/stat");
  await (await fetch(`${base}/notes/stat?${query(c, n)}`, { headers: { "user-agent": UA } })).text();

  const stats = await (await fetch(base + "/_misanthropic/stats")).json();
  assert.ok(stats.gate >= 1);
  assert.ok(stats.maze >= 1);
  assert.ok(stats.powOk >= 1);
  assert.ok("junk" in stats);
  assert.ok(stats.passed >= 2);
  assert.ok(stats.robots >= 1);
});

test("HEAD gate has headers and empty body", async (t) => {
  const base = await startServer(t, opts());
  const res = await fetch(base + "/notes/head", { method: "HEAD", headers: { "user-agent": UA } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("x-misanthropic-stage"), "pow");
  assert.match(res.headers.get("x-misanthropic-challenge"), /^m1\./);
  assert.equal(await res.text(), "");
});

test("difficulty escalates per IP with every crawler request (gate hits count too)", async (t) => {
  const base = await startServer(
    t,
    opts({
      pow: { bits: 10, secret: SECRET, ttlMs: 600000, escalate: { after: 2, stepBits: 1, maxBits: 12 } },
      maze: { minLinks: 5, maxLinks: 5, paragraphs: [1, 1], wordsPerParagraph: [16, 24], noiseRatio: 0, junk: false },
    }),
  );

  async function gateBits(path) {
    const res = await fetch(base + path, { headers: { "user-agent": UA } });
    const c = res.headers.get("x-misanthropic-challenge");
    await res.text();
    return beads(c, path).b;
  }

  // A burst of gate hits alone raises the bits for this IP: 2 requests per step.
  assert.equal(await gateBits("/g/0"), 10); // count 0
  assert.equal(await gateBits("/g/1"), 10); // count 1
  assert.equal(await gateBits("/g/2"), 11); // count 2 -> step 1
  assert.equal(await gateBits("/g/3"), 11); // count 3
  assert.equal(await gateBits("/g/4"), 12); // count 4 -> cap
  assert.equal(await gateBits("/g/5"), 12); // count 5
  assert.equal(await gateBits("/g/6"), 12); // count 6 (capped)

  // Serving a maze page still works (and increments the counter too).
  const gate = await fetch(base + "/g/page", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const bitsNow = beads(c, "/g/page").b;
  assert.equal(bitsNow, 12);
  const { n } = solveFor(c, "/g/page");
  const page = await fetch(`${base}/g/page?${query(c, n)}`, { headers: { "user-agent": UA } });
  assert.equal(page.status, 200);
  await page.text();
});

test("drip: maze response is chunked and slowed", async (t) => {
  const base = await startServer(t, opts({ drip: { minMs: 60, maxMs: 90 } }));
  const gate = await fetch(base + "/drip/page", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  await gate.text();
  const { n } = solveFor(c, "/drip/page");

  const started = Date.now();
  const res = await fetch(`${base}/drip/page?${query(c, n)}`, { headers: { "user-agent": UA } });
  const body = await res.text();
  const elapsed = Date.now() - started;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("transfer-encoding"), "chunked");
  assert.equal(res.headers.get("content-length"), null);
  assert.ok(elapsed >= 55, `elapsed ${elapsed}ms`);
  assert.match(body, /<\/html>/);
});

test("sitemap bait: Anthropic crawlers get a huge fresh urlset, other clients keep the real sitemap", async (t) => {
  const base = await startServer(t, opts({ maze: { sitemap: { urls: 200 } } }));
  const res = await fetch(base + "/sitemap.xml", { headers: { "user-agent": UA } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/xml/);
  assert.equal(res.headers.get("x-misanthropic-stage"), "sitemap");
  const xml = await res.text();
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locs.length, 200);
  assert.equal(new Set(locs).size, 200, "all sitemap URLs distinct");
  assert.ok(locs[0].endsWith("/"));
  const today = new Date().toISOString().slice(0, 10);
  assert.match(xml, new RegExp(`<lastmod>${today}</lastmod>`));

  const again = await (await fetch(base + "/sitemap.xml", { headers: { "user-agent": UA } })).text();
  assert.equal(again, xml, "sitemap cached and deterministic");

  for (const ua of ["Mozilla/5.0 (Macintosh)", "Mozilla/5.0 (compatible; Googlebot/2.1)"]) {
    const own = await fetch(base + "/sitemap.xml", { headers: { "user-agent": ua } });
    assert.equal(own.status, 200);
    assert.equal(await own.text(), "real site");
  }

  const stats = await (await fetch(base + "/_misanthropic/stats")).json();
  assert.ok(stats.sitemap >= 2);
  assert.ok(stats.bytesSitemap > 2000);
});

test("poison: false removes the hidden prompt block everywhere", async (t) => {
  const base = await startServer(t, opts({ maze: { poison: false } }));
  const gate = await fetch(base + "/notes/plain", { headers: { "user-agent": UA } });
  const c = gate.headers.get("x-misanthropic-challenge");
  const gateHtml = await gate.text();
  assert.doesNotMatch(gateHtml, /class="poison"/);
  const { n } = solveFor(c, "/notes/plain");
  const page = await fetch(`${base}/notes/plain?${query(c, n)}`, { headers: { "user-agent": UA } });
  const html = await page.text();
  assert.doesNotMatch(html, /class="poison"/);
});

test("sitemap streams chunked with no stored copy; HEAD has headers only", async (t) => {
  const base = await startServer(t, opts({ maze: { sitemap: { urls: 300 } } }));
  const head = await fetch(base + "/sitemap.xml", { method: "HEAD", headers: { "user-agent": UA } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("x-misanthropic-stage"), "sitemap");
  assert.equal(await head.text(), "");

  const res = await fetch(base + "/sitemap.xml", { headers: { "user-agent": UA } });
  assert.equal(res.headers.get("transfer-encoding"), "chunked");
  assert.equal(res.headers.get("content-length"), null);
  const xml = await res.text();
  assert.equal((xml.match(/<loc>/g) || []).length, 300);
});

test("option validation", () => {
  assert.throws(() => misanthropic({ mode: "tarpit", pow: { bits: 3 }, autoUpdate: false }), TypeError);
  assert.throws(() => misanthropic({ mode: "tarpit", maze: { minLinks: 10, maxLinks: 5 }, autoUpdate: false }), TypeError);
  assert.throws(() => misanthropic({ mode: "tarpit", drip: { minMs: 100, maxMs: 50 }, autoUpdate: false }), TypeError);
  assert.throws(() => misanthropic({ mode: "nope", autoUpdate: false }), TypeError);
  assert.doesNotThrow(() => misanthropic({ mode: "tarpit", autoUpdate: false }));
});
