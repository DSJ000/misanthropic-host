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

const path = require("node:path");
const { atomicWriteJson, readJson, dirSizeBytes } = require("./store");

const COUNTERS = [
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

const HOURLY_KEEP_MS = 45 * 24 * 60 * 60 * 1000;
const DAILY_KEEP_MS = 800 * 24 * 60 * 60 * 1000;
const MAX_DATA_BYTES = 512 * 1024 * 1024;
const FLUSH_MS = 2000;

function emptyTotals() {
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

function emptyBucket() {
  const bucket = {};
  for (const key of COUNTERS) bucket[key] = 0;
  return bucket;
}

function copyTotals(src) {
  const out = emptyTotals();
  if (!src || typeof src !== "object") return out;
  if (Number.isFinite(src.since) && src.since > 0) out.since = src.since;
  for (const key of COUNTERS) {
    const value = Number(src[key]);
    out[key] = Number.isFinite(value) && value >= 0 ? value : 0;
  }
  out.agents = {};
  if (src.agents && typeof src.agents === "object") {
    for (const [ua, count] of Object.entries(src.agents)) {
      const n = Number(count);
      if (!ua || !Number.isFinite(n) || n < 0) continue;
      if (Object.keys(out.agents).length >= 64 && !(String(ua).slice(0, 120) in out.agents)) continue;
      out.agents[String(ua).slice(0, 120)] = n;
    }
  }
  return out;
}

function diffTotals(current, previous) {
  const delta = emptyBucket();
  for (const key of COUNTERS) {
    delta[key] = Math.max(0, (Number(current[key]) || 0) - (Number(previous[key]) || 0));
  }
  return delta;
}

function addBucket(target, delta) {
  for (const key of COUNTERS) target[key] = (Number(target[key]) || 0) + (Number(delta[key]) || 0);
}

function hourKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 13);
}

function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function pruneMap(map, keepMs, now, parseKey) {
  for (const key of Object.keys(map)) {
    const ts = parseKey(key);
    if (!Number.isFinite(ts) || now - ts > keepMs) delete map[key];
  }
}

function parseHour(key) {
  const ts = Date.parse(key + ":00:00.000Z");
  return ts;
}

function parseDay(key) {
  return Date.parse(key + "T00:00:00.000Z");
}

function derived(totals) {
  const bytesServed =
    (totals.bytesGate || 0) + (totals.bytesMaze || 0) + (totals.bytesJunk || 0) + (totals.bytesSitemap || 0);
  const crawlerRequests = (totals.gate || 0) + (totals.maze || 0) + (totals.junk || 0) + (totals.sitemap || 0);
  return {
    crawlersStopped: totals.gate || 0,
    crawlerRequests,
    bytesServed,
    pagesWasted: totals.pagesWasted || 0,
    timeWastedMs: Math.round(totals.timeWastedMs || 0),
    powOk: totals.powOk || 0,
    powFail: totals.powFail || 0,
  };
}

function createStatsStore(dataDir, getLiveStats) {
  const file = path.join(dataDir, "stats.json");
  const loaded = readJson(file, null);
  const state = {
    version: 1,
    totals: copyTotals(loaded && loaded.totals),
    hourly: loaded && loaded.hourly && typeof loaded.hourly === "object" ? loaded.hourly : {},
    daily: loaded && loaded.daily && typeof loaded.daily === "object" ? loaded.daily : {},
    updatedAt: Date.now(),
  };
  if (!loaded) state.totals.since = Date.now();

  let last = copyTotals(state.totals);
  let timer = null;
  let stopped = false;

  function live() {
    const current = typeof getLiveStats === "function" ? getLiveStats() : null;
    return current ? copyTotals(current) : copyTotals(state.totals);
  }

  function prune(now = Date.now()) {
    pruneMap(state.hourly, HOURLY_KEEP_MS, now, parseHour);
    pruneMap(state.daily, DAILY_KEEP_MS, now, parseDay);
    if (dirSizeBytes(dataDir) > MAX_DATA_BYTES) {
      const hours = Object.keys(state.hourly).sort();
      for (const key of hours.slice(0, Math.ceil(hours.length / 2))) delete state.hourly[key];
    }
  }

  function capture(now = Date.now()) {
    const current = live();
    const delta = diffTotals(current, last);
    const hour = hourKey(now);
    const day = dayKey(now);
    if (!state.hourly[hour]) state.hourly[hour] = emptyBucket();
    if (!state.daily[day]) state.daily[day] = emptyBucket();
    addBucket(state.hourly[hour], delta);
    addBucket(state.daily[day], delta);
    state.totals = current;
    state.updatedAt = now;
    last = copyTotals(current);
    prune(now);
  }

  function save() {
    atomicWriteJson(file, {
      version: 1,
      totals: state.totals,
      hourly: state.hourly,
      daily: state.daily,
      updatedAt: state.updatedAt,
    });
  }

  function flush() {
    if (stopped && !getLiveStats) return snapshot();
    capture();
    save();
    return snapshot();
  }

  function snapshot() {
    capture();
    const totals = copyTotals(state.totals);
    return {
      totals,
      derived: derived(totals),
      hourly: state.hourly,
      daily: state.daily,
      updatedAt: state.updatedAt,
      agents: Object.entries(totals.agents)
        .map(([ua, count]) => ({ ua, count }))
        .sort((a, b) => b.count - a.count || a.ua.localeCompare(b.ua)),
    };
  }

  function series(map, keys) {
    return keys.map((key) => ({ key, ...(map[key] || emptyBucket()) }));
  }

  function recentHours(count = 24, now = Date.now()) {
    const keys = [];
    for (let i = count - 1; i >= 0; i--) keys.push(hourKey(now - i * 60 * 60 * 1000));
    return series(state.hourly, keys);
  }

  function recentDays(count = 30, now = Date.now()) {
    const keys = [];
    for (let i = count - 1; i >= 0; i--) keys.push(dayKey(now - i * 24 * 60 * 60 * 1000));
    return series(state.daily, keys);
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      try {
        flush();
      } catch (err) {
        console.warn("Misanthropic: stats flush failed:", err && err.message ? err.message : err);
      }
    }, FLUSH_MS);
    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    try {
      capture();
      save();
    } catch (err) {
      console.warn("Misanthropic: stats shutdown flush failed:", err && err.message ? err.message : err);
    }
  }

  prune();
  save();

  return {
    seed: copyTotals(state.totals),
    flush,
    snapshot,
    recentHours,
    recentDays,
    start,
    stop,
  };
}

module.exports = {
  COUNTERS,
  createStatsStore,
  emptyTotals,
  derived,
};
