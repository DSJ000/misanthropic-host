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

function emptyTotals() {
  return {
    hits: 0,
    denied: 0,
    robots: 0,
    pagesWasted: 0,
    gate: 0,
    maze: 0,
    junk: 0,
    sitemap: 0,
    timeWastedMs: 0,
    bytes: 0,
    agents: {},
  };
}

function trackAgent(agents, ua) {
  if (!ua) return;
  const key = String(ua).slice(0, 120);
  if (key in agents) {
    agents[key]++;
  } else if (Object.keys(agents).length < 64) {
    agents[key] = 1;
  }
}

function formatMs(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function normalizeLog(value) {
  if (value === undefined || value === false) return null;
  if (value === true) {
    return { write: (line) => console.log(line), summaryEvery: 1 };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("log must be a boolean or object");
  }
  if (value.enabled === false) return null;
  const write = value.write ?? ((line) => console.log(line));
  if (typeof write !== "function") throw new TypeError("log.write must be a function");
  const summaryEvery = value.summaryEvery ?? 1;
  if (!Number.isInteger(summaryEvery) || summaryEvery < 1) {
    throw new TypeError("log.summaryEvery must be an integer >= 1");
  }
  return { write, summaryEvery };
}

function createLogger(option) {
  const cfg = normalizeLog(option);
  if (!cfg) return null;

  const totals = emptyTotals();

  function snapshot() {
    return {
      hits: totals.hits,
      denied: totals.denied,
      robots: totals.robots,
      pagesWasted: totals.pagesWasted,
      gate: totals.gate,
      maze: totals.maze,
      junk: totals.junk,
      sitemap: totals.sitemap,
      timeWastedMs: Math.round(totals.timeWastedMs),
      bytes: totals.bytes,
      agents: { ...totals.agents },
    };
  }

  function hit(event) {
    totals.hits++;
    if (event.stage === "deny") totals.denied++;
    if (event.stage === "robots") totals.robots++;
    if (event.stage === "gate") totals.gate++;
    if (event.stage === "maze") totals.maze++;
    if (event.stage === "junk") totals.junk++;
    if (event.stage === "sitemap") totals.sitemap++;
    if (event.wasted) totals.pagesWasted++;
    totals.timeWastedMs += event.timeMs;
    totals.bytes += event.bytes || 0;
    trackAgent(totals.agents, event.ua);

    const ua = event.ua ? JSON.stringify(String(event.ua).slice(0, 120)) : '""';
    cfg.write(
      `Misanthropic: Claude hit ip=${event.ip || "-"} ua=${ua} ${event.method} ${event.path} ` +
        `stage=${event.stage} status=${event.status} time=${formatMs(event.timeMs)} ` +
        `pagesWasted=${totals.pagesWasted} timeWasted=${formatMs(totals.timeWastedMs)} hits=${totals.hits}`,
    );

    if (totals.hits % cfg.summaryEvery === 0) {
      cfg.write(
        `Misanthropic: Claude totals hits=${totals.hits} pagesWasted=${totals.pagesWasted} ` +
          `timeWasted=${formatMs(totals.timeWastedMs)} bytes=${totals.bytes} ` +
          `gate=${totals.gate} maze=${totals.maze} junk=${totals.junk} sitemap=${totals.sitemap} ` +
          `denied=${totals.denied} robots=${totals.robots}`,
      );
    }
  }

  function watch(req, res, event) {
    const start = process.hrtime.bigint();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const timeMs = Number(process.hrtime.bigint() - start) / 1e6;
      hit({ ...event, timeMs });
    };
    res.once("finish", finish);
    res.once("close", finish);
  }

  return { watch, snapshot, totals };
}

module.exports = { createLogger, normalizeLog };
