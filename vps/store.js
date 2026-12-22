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
const fs = require("node:fs");
const path = require("node:path");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function atomicWriteFile(file, contents, mode = 0o600) {
  ensureDir(path.dirname(file));
  const tmp = file + "." + process.pid + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
  const fd = fs.openSync(tmp, "w", mode);
  try {
    fs.writeFileSync(fd, contents);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function atomicWriteJson(file, value) {
  atomicWriteFile(file, JSON.stringify(value));
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === "ENOENT") return fallback;
    const backup = file + ".corrupt-" + Date.now();
    try {
      fs.renameSync(file, backup);
    } catch {
      // Keep going with the fallback so the tarpit can still start.
    }
    console.warn("Misanthropic: could not read " + file + "; starting from empty state.");
    return fallback;
  }
}

function readSecretFile(file) {
  try {
    const value = fs.readFileSync(file, "utf8").trim();
    return value || null;
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

function loadOrCreateSecret(file) {
  const existing = readSecretFile(file);
  if (existing) return existing;
  const secret = crypto.randomBytes(32).toString("hex");
  atomicWriteFile(file, secret + "\n", 0o600);
  return secret;
}

function dirSizeBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === "ENOENT") return 0;
    throw err;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // Ignore files that disappear during a prune pass.
      }
    }
  }
  return total;
}

module.exports = {
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJson,
  loadOrCreateSecret,
  dirSizeBytes,
};
