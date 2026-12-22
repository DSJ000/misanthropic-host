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

const http = require("node:http");
const path = require("node:path");
const { isIP } = require("node:net");
const misanthropic = require("..");
const { ensureDir, loadOrCreateSecret } = require("./store");
const { createAuthStore } = require("./auth");
const { createStatsStore } = require("./stats-store");
const { isPortalPath, handlePortal } = require("./portal");

function firstHeader(value) {
  if (!value) return "";
  return String(value).split(",")[0].trim();
}

function envFlag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "off", "no"].includes(String(raw).toLowerCase());
}

function firstPort(...values) {
  for (const value of values) {
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

// "Full nastiest" tarpit settings (BENCHMARKS.md, "Configuration (NASTY)").
// Drip keeps the slower library default of 10-65 s per response; the benchmark
// only shortened it to 3-8 s to keep the run short. The HMAC secret is never
// hard-coded: TARPIT_SECRET if set, otherwise random per process.
const NASTY = Object.freeze({
  pow: Object.freeze({
    bits: 20,
    ttlMs: 600000,
    escalate: Object.freeze({ after: 5, stepBits: 1, maxBits: 26 }),
  }),
  maze: Object.freeze({
    minLinks: 100,
    maxLinks: 120,
    paragraphs: Object.freeze([10, 12]),
    wordsPerParagraph: Object.freeze([120, 160]),
    noiseRatio: 1.0,
    junk: Object.freeze({ bytes: 1048576 }),
    sitemap: Object.freeze({ urls: 50000 }),
    poison: true,
  }),
  drip: Object.freeze({ minMs: 10000, maxMs: 65000 }),
});

function envValue(name) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === "") return undefined;
  return String(raw).trim();
}

function envNumber(name, fallback) {
  const raw = envValue(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new TypeError(name + " must be a number");
  return value;
}

function envInt(name, fallback) {
  const value = envNumber(name, fallback);
  if (!Number.isInteger(value)) throw new TypeError(name + " must be an integer");
  return value;
}

function envRange(name, fallback) {
  const raw = envValue(name);
  if (raw === undefined) return [...fallback];
  const parts = raw.split(/[,\-]/).map((part) => Number(part.trim()));
  if (parts.length !== 2 || !parts.every(Number.isInteger)) {
    throw new TypeError(name + ' must be two integers, e.g. "10,12"');
  }
  return parts;
}

function readTarpitOptions() {
  return {
    pow: {
      bits: envInt("POW_BITS", NASTY.pow.bits),
      ttlMs: envNumber("POW_TTL_MS", NASTY.pow.ttlMs),
      escalate: {
        after: envInt("POW_ESCALATE_AFTER", NASTY.pow.escalate.after),
        stepBits: envInt("POW_ESCALATE_STEP_BITS", NASTY.pow.escalate.stepBits),
        maxBits: envInt("POW_ESCALATE_MAX_BITS", NASTY.pow.escalate.maxBits),
      },
    },
    maze: {
      minLinks: envInt("MAZE_MIN_LINKS", NASTY.maze.minLinks),
      maxLinks: envInt("MAZE_MAX_LINKS", NASTY.maze.maxLinks),
      paragraphs: envRange("MAZE_PARAGRAPHS", NASTY.maze.paragraphs),
      wordsPerParagraph: envRange("MAZE_WORDS", NASTY.maze.wordsPerParagraph),
      noiseRatio: envNumber("MAZE_NOISE_RATIO", NASTY.maze.noiseRatio),
      junk: { bytes: envInt("MAZE_JUNK_BYTES", NASTY.maze.junk.bytes) },
      sitemap: { urls: envInt("MAZE_SITEMAP_URLS", NASTY.maze.sitemap.urls) },
      poison: envFlag("MAZE_POISON", NASTY.maze.poison),
    },
    drip: {
      minMs: envNumber("DRIP_MIN_MS", NASTY.drip.minMs),
      maxMs: envNumber("DRIP_MAX_MS", NASTY.drip.maxMs),
    },
  };
}

function readConfig(overrides = {}) {
  const port = Number(overrides.port ?? firstPort(process.env.PORT, process.env.SERVER_PORT) ?? 4100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError("PORT must be an integer in [0, 65535]");
  }
  const mode = overrides.mode ?? process.env.MODE ?? "tarpit";
  if (mode !== "deny" && mode !== "tarpit") {
    throw new TypeError('MODE must be "deny" or "tarpit"');
  }
  return {
    host: overrides.host ?? process.env.HOST ?? "0.0.0.0",
    port,
    mode,
    log: overrides.log ?? envFlag("LOG", true),
    autoUpdate: overrides.autoUpdate ?? envFlag("AUTO_UPDATE", true),
    drip: overrides.drip ?? envFlag("DRIP", true),
    secret: overrides.secret ?? process.env.PROXY_SECRET ?? "",
    tarpitSecret: overrides.tarpitSecret ?? process.env.TARPIT_SECRET,
    userAgents: overrides.userAgents ?? envFlag("USER_AGENTS", true),
    tarpit: overrides.tarpit ?? readTarpitOptions(),
    dataDir: path.resolve(overrides.dataDir ?? envValue("DATA_DIR") ?? "./data"),
    sessionSecret: overrides.sessionSecret ?? envValue("SESSION_SECRET") ?? "",
    signupCode: overrides.signupCode ?? envValue("SIGNUP_CODE") ?? "",
  };
}

function applyProxyHeaders(req) {
  const forwardedHost = firstHeader(req.headers["x-forwarded-host"]);
  if (forwardedHost) req.headers.host = forwardedHost;

  const forwardedFor = firstHeader(req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"]);
  if (forwardedFor && isIP(forwardedFor)) req.ip = forwardedFor;
}

function createVpsServer(overrides = {}) {
  const cfg = readConfig(overrides);
  ensureDir(cfg.dataDir);
  if (!cfg.sessionSecret) {
    cfg.sessionSecret = loadOrCreateSecret(path.join(cfg.dataDir, "session.secret"));
  }

  const auth = createAuthStore(cfg.dataDir, { signupCode: cfg.signupCode, sessionSecret: cfg.sessionSecret });
  let protect;
  const statsStore = createStatsStore(cfg.dataDir, () => (protect && protect.getStats ? protect.getStats() : null));

  protect = misanthropic({
    mode: cfg.mode,
    log: cfg.log,
    autoUpdate: cfg.autoUpdate,
    userAgents: cfg.userAgents,
    drip: cfg.drip ? cfg.tarpit.drip : false,
    statsPublic: false,
    statsSeed: statsStore.seed,
    pow: {
      ...cfg.tarpit.pow,
      ...(cfg.tarpitSecret ? { secret: cfg.tarpitSecret } : {}),
    },
    maze: cfg.tarpit.maze,
  });

  statsStore.start();

  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    const pathname = url.split("?")[0];

    if ((req.method === "GET" || req.method === "HEAD") && pathname === "/healthz") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": "2",
      });
      return res.end(req.method === "HEAD" ? undefined : "ok");
    }

    // Portal and login stay reachable for people even when PROXY_SECRET is set.
    // Crawler requests still go through the tarpit first, including on these paths.
    if (isPortalPath(pathname)) {
      applyProxyHeaders(req);
      protect(req, res, () => {
        Promise.resolve(handlePortal(req, res, { auth, statsStore })).catch(() => {
          if (!res.headersSent) {
            res.writeHead(500, {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "no-store",
            });
          }
          res.end(req.method === "HEAD" ? undefined : "error");
        });
      });
      return;
    }

    if (cfg.secret && req.headers["x-misanthropic-proxy"] !== cfg.secret) {
      res.writeHead(401, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": "12",
      });
      return res.end(req.method === "HEAD" ? undefined : "unauthorized");
    }

    applyProxyHeaders(req);

    protect(req, res, () => {
      const body = "Misanthropic VPS tarpit. Non-crawler requests are not served here.";
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": String(Buffer.byteLength(body)),
      });
      res.end(req.method === "HEAD" ? undefined : body);
    });
  });

  server.on("close", () => {
    statsStore.stop();
  });

  server.misanthropic = cfg;
  server.auth = auth;
  server.statsStore = statsStore;
  return server;
}

function start(overrides = {}) {
  const server = createVpsServer(overrides);
  const { host, port, mode } = server.misanthropic;
  server.listen(port, host, () => {
    const address = server.address();
    console.log(`Misanthropic VPS listening on ${host}:${address.port} mode=${mode}`);
    const t = server.misanthropic.tarpit;
    const dripText = server.misanthropic.drip ? t.drip.minMs + "-" + t.drip.maxMs + "ms" : "off";
    console.log(
      "Tarpit settings: pow.bits=" + t.pow.bits + " pow.ttlMs=" + t.pow.ttlMs +
        " escalate=after " + t.pow.escalate.after + "/+" + t.pow.escalate.stepBits + "/max " + t.pow.escalate.maxBits +
        " links=" + t.maze.minLinks + "-" + t.maze.maxLinks + " paragraphs=" + t.maze.paragraphs.join("-") +
        " words=" + t.maze.wordsPerParagraph.join("-") + " noise=" + t.maze.noiseRatio +
        " junk=" + t.maze.junk.bytes + "B sitemap=" + t.maze.sitemap.urls + " poison=" + t.maze.poison +
        " drip=" + dripText + " autoUpdate=" + server.misanthropic.autoUpdate,
    );
    console.log("Portal: /login  /signup  /portal    data directory: " + server.misanthropic.dataDir);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return server;
}

if (require.main === module) start();

module.exports = { createVpsServer, start, readConfig, NASTY };
