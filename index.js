/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

"use strict";

const crypto = require("node:crypto");
const { BlockList, isIP } = require("node:net");
const snapshot = require("./lib/bots.json");
const pow = require("./lib/pow");
const { getModel, makeRng } = require("./lib/markov");
const maze = require("./lib/maze");
const { createLogger } = require("./lib/log");

const feedUrl = "https://claude.com/crawling/bots.json";
const crawler = /(?:^|[^a-z0-9_-])(?:ClaudeBot|Claude-User|Claude-SearchBot)(?![a-z0-9_-])/i;

function compile(feed) {
  if (!Array.isArray(feed?.prefixes) || !feed.prefixes.length || feed.prefixes.length > 2048) {
    throw new Error("Invalid crawler list");
  }
  const list = new BlockList();
  for (const entry of feed.prefixes) {
    const v4 = typeof entry.ipv4Prefix === "string";
    const prefix = v4 ? entry.ipv4Prefix : entry.ipv6Prefix;
    const parts = typeof prefix === "string" && /^([^/%]+)\/(\d{1,3})$/.exec(prefix);
    if (!parts || isIP(parts[1]) !== (v4 ? 4 : 6) || Number(parts[2]) < (v4 ? 16 : 32)) {
      throw new Error("Invalid or unexpectedly broad crawler range");
    }
    list.addSubnet(parts[1], Number(parts[2]), v4 ? "ipv4" : "ipv6");
  }
  return list;
}

function intIn(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function rangeIn(value, name, min, max) {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new TypeError(`${name} must be a [min, max] pair`);
  }
  intIn(value[0], `${name}[0]`, min, max);
  intIn(value[1], `${name}[1]`, min, max);
  if (value[0] > value[1]) throw new TypeError(`${name} min must be <= max`);
  return value;
}

function normalizeTarpit(options) {
  const p = options.pow ?? {};
  const m = options.maze ?? {};

  const bits = intIn(p.bits ?? 18, "pow.bits", 8, 28);
  const ttlMs = p.ttlMs ?? 600000;
  if (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new TypeError("pow.ttlMs must be a positive number");
  }
  const secret = p.secret !== undefined ? String(p.secret) : crypto.randomBytes(32).toString("hex");

  let escalate = null;
  if (p.escalate !== false) {
    const e = p.escalate ?? {};
    const after = intIn(e.after ?? 10, "pow.escalate.after", 1, 1e6);
    const stepBits = intIn(e.stepBits ?? 1, "pow.escalate.stepBits", 1, 20);
    const maxBits = intIn(e.maxBits ?? Math.max(22, bits), "pow.escalate.maxBits", bits, 28);
    escalate = { after, stepBits, maxBits };
  }

  const minLinks = intIn(m.minLinks ?? 40, "maze.minLinks", 1, 500);
  const maxLinks = intIn(m.maxLinks ?? 120, "maze.maxLinks", minLinks, 500);
  const paragraphs = rangeIn(m.paragraphs ?? [6, 12], "maze.paragraphs", 1, 50);
  const wordsPerParagraph = rangeIn(m.wordsPerParagraph ?? [60, 160], "maze.wordsPerParagraph", 8, 500);
  const noiseRatio = m.noiseRatio ?? 0.5;
  if (typeof noiseRatio !== "number" || !Number.isFinite(noiseRatio) || noiseRatio < 0 || noiseRatio > 4) {
    throw new TypeError("maze.noiseRatio must be a number in [0, 4]");
  }
  let junk = null;
  if (m.junk !== false) {
    const j = m.junk ?? {};
    junk = { bytes: intIn(j.bytes ?? 262144, "maze.junk.bytes", 1024, 2000000) };
  }
  let sitemap = null;
  if (m.sitemap !== false) {
    const s = m.sitemap ?? {};
    sitemap = { urls: intIn(s.urls ?? 50000, "maze.sitemap.urls", 1, 50000) };
  }
  const poison = m.poison !== false;

  let drip = null;
  if (options.drip !== false) {
    const d = options.drip ?? {};
    const minMs = d.minMs ?? 10000;
    const maxMs = d.maxMs ?? 65000;
    if (typeof minMs !== "number" || typeof maxMs !== "number" || minMs < 0 || maxMs < minMs) {
      throw new TypeError("drip must have 0 <= minMs <= maxMs");
    }
    drip = { minMs, maxMs };
  }

  const stats = options.stats !== false;
  const model = getModel(m.corpus);

  return {
    pow: { bits, ttlMs, secret, escalate },
    maze: { minLinks, maxLinks, paragraphs, wordsPerParagraph, noiseRatio, junk, sitemap, poison, corpus: m.corpus, model },
    drip,
    stats,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = function misanthropic(options = {}) {
  const { autoUpdate = true, userAgents = true, mode = "deny" } = options;
  if (mode !== "deny" && mode !== "tarpit") throw new TypeError('mode must be "deny" or "tarpit"');

  const cfg = mode === "tarpit" ? normalizeTarpit(options) : null;
  const logger = createLogger(options.log);

  let list = compile(snapshot);
  let version = Date.parse(snapshot.creationTime);
  let nextUpdate = 0;

  async function refresh() {
    nextUpdate = Date.now() + 6 * 60 * 60 * 1000;
    try {
      const response = await fetch(feedUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Feed unavailable");
      const feed = await response.json();
      const timestamp = Date.parse(feed.creationTime);
      if (!Number.isFinite(timestamp) || timestamp < version) throw new Error("Stale list");
      // Swap only after the whole replacement validates.
      list = compile(feed);
      version = timestamp;
    } catch {
      nextUpdate = Date.now() + 15 * 60 * 1000;
      console.warn("Misanthropic: crawler list update failed; keeping last known ranges.");
    }
  }

  if (autoUpdate) void refresh();

  // Tarpit runtime state (only allocated in tarpit mode).
  const stats = cfg ? seedStats(options.statsSeed) : null;
  const served = new Map();

  /**
   * Stream the fake sitemap straight to the response: no stored XML, no URL set,
   * no per-URL memory. Deterministic per (secret, date); O(chunk) memory.
   */
  async function sendSitemap(req, res, origin, hit) {
    const date = new Date().toISOString().slice(0, 10);
    const count = cfg.maze.sitemap.urls;
    const rng = makeRng(cfg.pow.secret + "|sitemap|" + date);

    res.writeHead(200, {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Misanthropic-Stage": "sitemap",
      "Transfer-Encoding": "chunked",
    });
    stats.sitemap++;
    if (req.method === "HEAD") return res.end();

    let closed = false;
    res.on("close", () => {
      closed = true;
    });
    const write = async (chunk) => {
      if (closed || !chunk) return;
      const buf = Buffer.from(chunk, "utf8");
      stats.bytesSitemap += buf.length;
      if (hit) hit.bytes += buf.length;
      if (!res.write(buf) && !closed) {
        await new Promise((resolve) => {
          const done = () => {
            res.removeListener("drain", done);
            res.removeListener("close", done);
            resolve();
          };
          res.once("drain", done);
          res.once("close", done);
        });
      }
    };

    const drip = cfg.drip;
    const flushTarget = drip
      ? Math.max(1, Math.min(240, Math.round(count / 250)))
      : Math.max(1, Math.ceil(count / 500));
    const perFlush = Math.max(1, Math.ceil((count - 1) / flushTarget));
    const flushCount = Math.max(1, Math.ceil((count - 1) / perFlush));
    const delay = drip ? (drip.minMs + Math.random() * (drip.maxMs - drip.minMs)) / flushCount : 0;

    try {
      await write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n');
      await write(
        `<url><loc>${origin}/</loc><lastmod>${date}</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>\n`,
      );
      let id = 1;
      while (id < count && !closed) {
        const end = Math.min(count, id + perFlush);
        let chunk = "";
        for (; id < end; id++) {
          let p = maze.slugPath(rng);
          const suffix = id.toString(36);
          p = p.includes(".html") ? p.replace(/\.html$/, `-${suffix}.html`) : `${p}-${suffix}`;
          chunk += `<url><loc>${origin}${p}</loc><lastmod>${date}</lastmod><changefreq>hourly</changefreq><priority>0.8</priority></url>\n`;
        }
        await write(chunk);
        if (delay > 0 && id < count && !closed) await sleep(delay);
      }
      await write("</urlset>\n");
      if (!closed) res.end();
    } catch {
      closed = true;
    }
  }

  function trackAgent(ua) {
    if (!ua) return;
    const key = String(ua).slice(0, 120);
    if (key in stats.agents) {
      stats.agents[key]++;
    } else if (Object.keys(stats.agents).length < 64) {
      stats.agents[key] = 1;
    }
  }

  function countFor(ip) {
    const entry = served.get(ip);
    return entry ? entry.count : 0;
  }

  function noteServed(ip) {
    let entry = served.get(ip);
    if (!entry) {
      if (served.size >= 5000) {
        let oldestKey = null;
        let oldest = Infinity;
        for (const [key, value] of served) {
          if (value.seen < oldest) {
            oldest = value.seen;
            oldestKey = key;
          }
        }
        if (oldestKey !== null) served.delete(oldestKey);
      }
      entry = { count: 0, seen: 0 };
      served.set(ip, entry);
    }
    entry.count++;
    entry.seen = Date.now();
  }

  function noteTime(res) {
    if (!cfg) return;
    const start = process.hrtime.bigint();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      stats.timeWastedMs += Number(process.hrtime.bigint() - start) / 1e6;
    };
    res.once("finish", finish);
    res.once("close", finish);
  }

  function bitsFor(ip) {
    const base = cfg.pow.bits;
    const esc = cfg.pow.escalate;
    if (!esc) return base;
    return Math.min(base + esc.stepBits * Math.floor(countFor(ip) / esc.after), esc.maxBits);
  }

  function sendBody(req, res, status, headers, body) {
    const buf = Buffer.from(body, "utf8");
    const isHead = req.method === "HEAD";
    if (!cfg.drip || isHead) {
      res.writeHead(status, { ...headers, "Content-Length": String(buf.length) });
      res.end(isHead ? undefined : buf);
      return;
    }
    const { minMs, maxMs } = cfg.drip;
    const total = minMs + Math.random() * (maxMs - minMs);
    const chunkCount = Math.max(1, Math.min(240, Math.max(40, Math.round(buf.length / 300))));
    const chunkSize = Math.max(1, Math.ceil(buf.length / chunkCount));
    const stepCount = Math.ceil(buf.length / chunkSize);
    const delay = total / stepCount;

    res.writeHead(status, { ...headers, "Transfer-Encoding": "chunked" });
    let offset = 0;
    let closed = false;
    res.on("close", () => {
      closed = true;
    });
    (async () => {
      try {
        while (offset < buf.length && !closed) {
          const end = Math.min(offset + chunkSize, buf.length);
          res.write(buf.subarray(offset, end));
          offset = end;
          if (offset < buf.length && !closed) await sleep(delay);
        }
        if (!closed) res.end();
      } catch {
        closed = true;
      }
    })();
  }

  function denyCrawlers(req, res, next) {
    if (autoUpdate && Date.now() >= nextUpdate) void refresh();

    const rawUrl = req.originalUrl ?? req.url ?? "/";
    const qIndex = rawUrl.indexOf("?");
    const pathname = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex);
    const isRead = req.method === "GET" || req.method === "HEAD";

    // Express applies its trust proxy policy to req.ip. Plain Node uses the peer.
    const ip = req.ip ?? req.socket?.remoteAddress;
    const family = isIP(ip);
    const blockedIp = Boolean(family && list.check(ip, family === 4 ? "ipv4" : "ipv6"));
    const ua = req.headers["user-agent"] ?? "";
    const blockedUa = Boolean(userAgents && crawler.test(ua));
    const isCrawler = blockedIp || blockedUa;
    const hit = {
      ip: ip || "",
      ua,
      method: req.method,
      path: pathname,
      stage: "deny",
      status: 403,
      wasted: false,
      bytes: 0,
    };

    if (isRead && pathname === "/robots.txt") {
      if (cfg) stats.robots++;
      if (logger && isCrawler) {
        hit.stage = "robots";
        hit.status = 200;
        logger.watch(req, res, hit);
      }
      return next();
    }

    if (cfg && isRead && pathname === "/_misanthropic/stats" && options.statsPublic !== false) {
      const body = JSON.stringify({ ...stats, timeWastedMs: Math.round(stats.timeWastedMs) });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": String(Buffer.byteLength(body)),
      });
      return res.end(body);
    }

    if (!isCrawler) {
      if (cfg) stats.passed++;
      return next();
    }

    if (mode === "deny") {
      if (logger) logger.watch(req, res, hit);
      res.writeHead(403, { "Cache-Control": "private, no-store", "Content-Length": "0" });
      return res.end();
    }

    // ---- Tarpit mode ----
    if (cfg.maze.sitemap && isRead && pathname === "/sitemap.xml") {
      const proto = req.headers["x-forwarded-proto"] || "https";
      const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
      const origin = `${String(proto).split(",")[0].trim()}://${String(host).split(",")[0].trim()}`;
      hit.stage = "sitemap";
      hit.status = 200;
      hit.wasted = true;
      stats.pagesWasted++;
      if (logger) logger.watch(req, res, hit);
      noteTime(res);
      return void sendSitemap(req, res, origin, hit);
    }
    const now = Date.now();
    const clientIp = ip || "";
    const bits = bitsFor(clientIp);
    const query = qIndex === -1 ? "" : rawUrl.slice(qIndex + 1);
    const params = new URLSearchParams(query);
    const c = params.get("c") || req.headers["x-misanthropic-challenge"] || null;
    const n = params.get("n") || req.headers["x-misanthropic-nonce"] || null;

    trackAgent(ua);

    const payload = c ? pow.verifyChallenge(cfg.pow.secret, c, { path: pathname, ua, now }) : null;
    let failure = "none";
    if (c) {
      if (!payload) failure = "challenge";
      else if (!isRead) failure = "method";
      else if (!n || !pow.verifyNonce(payload.s, payload.b, n)) failure = "nonce";
      else failure = "ok";
    }

    if (failure !== "ok") {
      stats.gate++;
      if (failure === "challenge" || failure === "nonce") stats.powFail++;
      // Count gate hits too: a burst of parallel gate requests must raise the
      // difficulty for that IP, not just successfully served pages.
      noteServed(clientIp);

      const challenge = payload
        ? c
        : pow.signChallenge(cfg.pow.secret, pathname, { bits, ttlMs: cfg.pow.ttlMs, now, ua });

      const page = maze.renderGate({
        path: pathname,
        challenge,
        secret: cfg.pow.secret,
        model: cfg.maze.model,
        poison: cfg.maze.poison,
        challengeOpts: { bits: bitsFor(clientIp), ttlMs: cfg.pow.ttlMs, now, ua },
        opts: cfg.maze,
      });
      stats.bytesGate += Buffer.byteLength(page);
      stats.pagesWasted++;
      hit.stage = "gate";
      hit.status = 403;
      hit.wasted = true;
      hit.bytes = Buffer.byteLength(page);
      if (logger) logger.watch(req, res, hit);
      noteTime(res);

      return sendBody(req, res, 403, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Misanthropic-Stage": "pow",
        "X-Misanthropic-Challenge": challenge,
      }, page);
    }

    stats.powOk++;
    noteServed(clientIp);

    const challengeOpts = {
      bits: bitsFor(clientIp),
      ttlMs: cfg.pow.ttlMs,
      now,
      ua,
    };

    const isJunk = pathname.startsWith("/junk/");
    const page = isJunk
      ? maze.renderJunk({
          path: pathname,
          secret: cfg.pow.secret,
          model: cfg.maze.model,
          challengeOpts,
          opts: cfg.maze,
        })
      : maze.renderMaze({
          path: pathname,
          secret: cfg.pow.secret,
          model: cfg.maze.model,
          challengeOpts,
          opts: cfg.maze,
        });

    const bytes = Buffer.byteLength(page);
    if (isJunk) {
      stats.junk++;
      stats.bytesJunk += bytes;
    } else {
      stats.maze++;
      stats.bytesMaze += bytes;
    }
    stats.pagesWasted++;
    hit.stage = isJunk ? "junk" : "maze";
    hit.status = 200;
    hit.wasted = true;
    hit.bytes = bytes;
    if (logger) logger.watch(req, res, hit);
    noteTime(res);

    return sendBody(req, res, 200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Misanthropic-Stage": "maze",
    }, page);
  }

  denyCrawlers.getStats = function getStats() {
    if (!stats) return null;
    return {
      ...stats,
      timeWastedMs: stats.timeWastedMs,
      agents: { ...stats.agents },
    };
  };

  return denyCrawlers;
}

const STAT_COUNTERS = [
  "gate",
  "maze",
  "junk",
  "powOk",
  "powFail",
  "passed",
  "robots",
  "bytesGate",
  "bytesMaze",
  "bytesJunk",
  "sitemap",
  "bytesSitemap",
  "pagesWasted",
  "timeWastedMs",
];

function emptyStats() {
  return {
    since: Date.now(),
    gate: 0,
    maze: 0,
    junk: 0,
    powOk: 0,
    powFail: 0,
    passed: 0,
    robots: 0,
    bytesGate: 0,
    bytesMaze: 0,
    bytesJunk: 0,
    sitemap: 0,
    bytesSitemap: 0,
    pagesWasted: 0,
    timeWastedMs: 0,
    agents: {},
  };
}

function seedStats(seed) {
  const stats = emptyStats();
  if (!seed || typeof seed !== "object") return stats;
  if (Number.isFinite(seed.since) && seed.since > 0) stats.since = seed.since;
  for (const key of STAT_COUNTERS) {
    const value = Number(seed[key]);
    if (Number.isFinite(value) && value >= 0) stats[key] = value;
  }
  if (seed.agents && typeof seed.agents === "object") {
    for (const [ua, count] of Object.entries(seed.agents)) {
      if (Object.keys(stats.agents).length >= 64) break;
      const n = Number(count);
      if (!ua || !Number.isFinite(n) || n < 0) continue;
      stats.agents[String(ua).slice(0, 120)] = n;
    }
  }
  return stats;
}
