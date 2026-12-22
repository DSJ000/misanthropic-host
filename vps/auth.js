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
const path = require("node:path");
const { atomicWriteJson, readJson } = require("./store");

const USERNAME_RE = /^[A-Za-z0-9_]{3,32}$/;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;
const MAX_USERS = 5000;
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 20000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_USER = 5;
const LOGIN_MAX_IP = 20;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const SIGNUP_MAX_IP = 10;
const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 });
const COOKIE = "mh_session";

function scryptHash(password, salt, params = SCRYPT) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      params.keylen,
      { N: params.N, r: params.r, p: params.p, maxmem: params.maxmem },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

function encodeHash(salt, key, params = SCRYPT) {
  return [
    "scrypt",
    params.N,
    params.r,
    params.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

function parseHash(stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  try {
    return {
      N,
      r,
      p,
      keylen: Buffer.from(parts[5], "base64url").length,
      maxmem: Math.max(SCRYPT.maxmem, 128 * N * r * p * 2),
      salt: Buffer.from(parts[4], "base64url"),
      key: Buffer.from(parts[5], "base64url"),
    };
  } catch {
    return null;
  }
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptHash(password, salt);
  return encodeHash(salt, key);
}

async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);
  const salt = parsed ? parsed.salt : crypto.randomBytes(16);
  const params = parsed
    ? { N: parsed.N, r: parsed.r, p: parsed.p, keylen: parsed.keylen, maxmem: parsed.maxmem }
    : SCRYPT;
  const key = await scryptHash(password, salt, params);
  if (!parsed || parsed.key.length !== key.length) return false;
  return crypto.timingSafeEqual(parsed.key, key);
}

function normalizeUsername(value) {
  return String(value || "").trim();
}

function usernameKey(value) {
  return normalizeUsername(value).toLowerCase();
}

function validUsername(value) {
  return USERNAME_RE.test(normalizeUsername(value));
}

function validPassword(value) {
  const password = String(value || "");
  return password.length >= MIN_PASSWORD && password.length <= MAX_PASSWORD;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function cookieHeader(name, value, { maxAgeSec, secure, clear = false } = {}) {
  const parts = [
    name + "=" + (clear ? "" : encodeURIComponent(value)),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  if (clear) parts.push("Max-Age=0");
  else if (Number.isFinite(maxAgeSec)) parts.push("Max-Age=" + Math.max(0, Math.floor(maxAgeSec)));
  return parts.join("; ");
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || "";
}

function pruneWindow(entry, now, windowMs) {
  if (!entry) return { count: 0, first: now, lockedUntil: 0 };
  if (entry.lockedUntil && entry.lockedUntil > now) return entry;
  if (!entry.first || now - entry.first > windowMs) return { count: 0, first: now, lockedUntil: 0 };
  return entry;
}

function signSessionId(secret, id) {
  return crypto.createHmac("sha256", secret).update(id).digest("hex");
}

function packCookie(secret, id) {
  return id + "." + signSessionId(secret, id);
}

function unpackCookie(secret, value) {
  const raw = String(value || "");
  const dot = raw.indexOf(".");
  if (dot !== 64) return null;
  const id = raw.slice(0, 64);
  const sig = raw.slice(65);
  if (!/^[0-9a-f]{64}$/.test(id) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const expected = signSessionId(secret, id);
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return id;
}

function createAuthStore(dataDir, options = {}) {
  const usersFile = path.join(dataDir, "users.json");
  const sessionsFile = path.join(dataDir, "sessions.json");
  const limitsFile = path.join(dataDir, "limits.json");
  const signupCode = options.signupCode || "";
  const sessionSecret = options.sessionSecret || "";
  if (!sessionSecret) throw new TypeError("sessionSecret is required");
  const dummyHashPromise = hashPassword(crypto.randomBytes(16).toString("hex"));

  let users = readJson(usersFile, { users: {} });
  if (!users || typeof users !== "object" || !users.users || typeof users.users !== "object") {
    users = { users: {} };
  }
  let sessions = readJson(sessionsFile, { sessions: {} });
  if (!sessions || typeof sessions !== "object" || !sessions.sessions || typeof sessions.sessions !== "object") {
    sessions = { sessions: {} };
  }
  let limits = readJson(limitsFile, { loginUser: {}, loginIp: {}, signupIp: {} });
  if (!limits || typeof limits !== "object") limits = { loginUser: {}, loginIp: {}, signupIp: {} };
  limits.loginUser = limits.loginUser && typeof limits.loginUser === "object" ? limits.loginUser : {};
  limits.loginIp = limits.loginIp && typeof limits.loginIp === "object" ? limits.loginIp : {};
  limits.signupIp = limits.signupIp && typeof limits.signupIp === "object" ? limits.signupIp : {};

  function saveUsers() {
    atomicWriteJson(usersFile, users);
  }
  function saveSessions() {
    atomicWriteJson(sessionsFile, sessions);
  }
  function saveLimits() {
    atomicWriteJson(limitsFile, limits);
  }

  function prune(now = Date.now()) {
    let sessionChanged = false;
    const sessionIds = Object.keys(sessions.sessions);
    for (const id of sessionIds) {
      const session = sessions.sessions[id];
      if (!session || !session.expiresAt || session.expiresAt <= now) {
        delete sessions.sessions[id];
        sessionChanged = true;
      }
    }
    if (sessionIds.length > MAX_SESSIONS) {
      const ordered = Object.entries(sessions.sessions).sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
      for (const [id] of ordered.slice(0, ordered.length - MAX_SESSIONS)) {
        delete sessions.sessions[id];
        sessionChanged = true;
      }
    }
    if (sessionChanged) saveSessions();

    let limitsChanged = false;
    for (const [bucket, windowMs] of [
      ["loginUser", LOGIN_WINDOW_MS],
      ["loginIp", LOGIN_WINDOW_MS],
      ["signupIp", SIGNUP_WINDOW_MS],
    ]) {
      for (const [key, entry] of Object.entries(limits[bucket])) {
        const locked = entry && entry.lockedUntil && entry.lockedUntil > now;
        const fresh = entry && entry.first && now - entry.first <= windowMs;
        if (!locked && !fresh) {
          delete limits[bucket][key];
          limitsChanged = true;
        }
      }
    }
    if (limitsChanged) saveLimits();
  }

  function tooMany(bucket, key, max, windowMs, now) {
    if (!key) return false;
    const entry = pruneWindow(limits[bucket][key], now, windowMs);
    limits[bucket][key] = entry;
    if (entry.lockedUntil && entry.lockedUntil > now) return true;
    return entry.count >= max;
  }

  function noteFailure(bucket, key, max, windowMs, now) {
    if (!key) return;
    const entry = pruneWindow(limits[bucket][key], now, windowMs);
    if (!entry.first || now - entry.first > windowMs) {
      entry.first = now;
      entry.count = 0;
    }
    entry.count += 1;
    if (entry.count >= max) entry.lockedUntil = now + windowMs;
    limits[bucket][key] = entry;
    saveLimits();
  }

  function clearFailures(bucket, key) {
    if (!key || !limits[bucket][key]) return;
    delete limits[bucket][key];
    saveLimits();
  }

  function createSession(username) {
    prune();
    const id = crypto.randomBytes(32).toString("hex");
    const now = Date.now();
    sessions.sessions[id] = {
      username,
      csrf: crypto.randomBytes(24).toString("hex"),
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    };
    saveSessions();
    return { id, ...sessions.sessions[id] };
  }

  function getSession(req) {
    prune();
    const cookies = parseCookies(req.headers.cookie);
    const id = unpackCookie(sessionSecret, cookies[COOKIE]);
    if (!id) return null;
    const session = sessions.sessions[id];
    if (!session || session.expiresAt <= Date.now()) {
      if (session) {
        delete sessions.sessions[id];
        saveSessions();
      }
      return null;
    }
    const user = users.users[usernameKey(session.username)];
    if (!user) return null;
    return { id, username: user.username, csrf: session.csrf, expiresAt: session.expiresAt };
  }

  function destroySession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const id = unpackCookie(sessionSecret, cookies[COOKIE]);
    if (id && sessions.sessions[id]) {
      delete sessions.sessions[id];
      saveSessions();
    }
  }

  async function signup({ username, password, confirm, code, ip }) {
    const now = Date.now();
    prune(now);
    if (tooMany("signupIp", ip, SIGNUP_MAX_IP, SIGNUP_WINDOW_MS, now)) {
      return { ok: false, error: "Too many sign-up attempts. Try again later." };
    }
    if (signupCode && String(code || "") !== signupCode) {
      noteFailure("signupIp", ip, SIGNUP_MAX_IP, SIGNUP_WINDOW_MS, now);
      return { ok: false, error: "Sign-up is restricted on this host." };
    }
    if (!validUsername(username)) {
      return { ok: false, error: "Username must be 3-32 letters, numbers, or underscores." };
    }
    if (!validPassword(password)) {
      return { ok: false, error: "Password must be 10-200 characters." };
    }
    if (String(password) !== String(confirm || "")) {
      return { ok: false, error: "Passwords do not match." };
    }
    const key = usernameKey(username);
    if (users.users[key]) {
      noteFailure("signupIp", ip, SIGNUP_MAX_IP, SIGNUP_WINDOW_MS, now);
      return { ok: false, error: "That username is already taken." };
    }
    if (Object.keys(users.users).length >= MAX_USERS) {
      return { ok: false, error: "This host is not accepting new accounts." };
    }
    const passwordHash = await hashPassword(String(password));
    users.users[key] = {
      username: normalizeUsername(username),
      passwordHash,
      createdAt: now,
    };
    saveUsers();
    const session = createSession(users.users[key].username);
    return { ok: true, session: { ...session, cookie: packCookie(sessionSecret, session.id) } };
  }

  async function login({ username, password, ip }) {
    const now = Date.now();
    prune(now);
    const userKey = usernameKey(username);
    if (
      tooMany("loginIp", ip, LOGIN_MAX_IP, LOGIN_WINDOW_MS, now) ||
      tooMany("loginUser", userKey, LOGIN_MAX_USER, LOGIN_WINDOW_MS, now)
    ) {
      return { ok: false, error: "Too many failed attempts. Try again later." };
    }
    const user = users.users[userKey];
    const dummyHash = await dummyHashPromise;
    const matched = await verifyPassword(String(password || ""), user ? user.passwordHash : dummyHash);
    if (!user || !matched) {
      noteFailure("loginIp", ip, LOGIN_MAX_IP, LOGIN_WINDOW_MS, now);
      noteFailure("loginUser", userKey || "unknown", LOGIN_MAX_USER, LOGIN_WINDOW_MS, now);
      return { ok: false, error: "Invalid username or password." };
    }
    clearFailures("loginUser", userKey);
    const session = createSession(user.username);
    return { ok: true, session: { ...session, cookie: packCookie(sessionSecret, session.id) } };
  }

  function csrfOk(session, token) {
    if (!session || !session.csrf || !token) return false;
    const a = Buffer.from(String(session.csrf));
    const b = Buffer.from(String(token));
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  prune();

  return {
    COOKIE,
    SESSION_TTL_MS,
    signupCodeRequired: Boolean(signupCode),
    signup,
    login,
    getSession,
    destroySession,
    createSession,
    csrfOk,
    prune,
    clientIp,
    cookieHeader,
  };
}

module.exports = {
  COOKIE,
  createAuthStore,
  hashPassword,
  verifyPassword,
  validUsername,
  validPassword,
  parseCookies,
  cookieHeader,
  clientIp,
};
