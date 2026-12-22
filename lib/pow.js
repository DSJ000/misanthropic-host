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

const VERSION = 1;
const MIN_BITS = 8;
const MAX_BITS = 28;
const HOUR = 3600000;
const NONCE_RE = /^[0-9]{1,12}$/;
const HEX16_RE = /^[0-9a-f]{16}$/;
const HEX8_RE = /^[0-9a-f]{8}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function hmac(secret, data) {
  return crypto.createHmac("sha256", secret).update(data).digest();
}

function sha256hex(s) {
  return crypto.createHash("sha256").update(s).digest("hex");
}

function uaTag(ua) {
  return sha256hex(ua || "").slice(0, 8);
}

function bucketStart(now) {
  return Math.floor(now / HOUR) * HOUR;
}

function clampBits(bits) {
  const n = Math.trunc(Number(bits));
  if (!Number.isFinite(n)) return 18;
  return Math.max(MIN_BITS, Math.min(MAX_BITS, n));
}

/**
 * Deterministic signed challenge for (secret, path, hour bucket).
 * e holds through the bucket plus ttlMs so a challenge minted at the end of
 * the hour stays valid for at least ttlMs.
 */
function signChallenge(secret, path, { bits = 18, ttlMs = 600000, now = Date.now(), ua = "" } = {}) {
  const b = clampBits(bits);
  const bucket = bucketStart(now);
  const seed = hmac(secret, "c:" + path + ":" + bucket).subarray(0, 8).toString("hex");
  const payload = {
    v: VERSION,
    p: path,
    s: seed,
    b,
    e: Math.floor((bucket + HOUR + ttlMs) / 1000),
    u: uaTag(ua),
  };
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(hmac(secret, "m1." + body));
  return "m1." + body + "." + sig;
}

/** Returns the payload when c is valid for (path, ua, now), else null. */
function verifyChallenge(secret, c, { path, ua = "", now = Date.now() } = {}) {
  if (typeof c !== "string" || c.length > 512) return null;
  const parts = c.split(".");
  if (parts.length !== 3 || parts[0] !== "m1") return null;
  const [, body, sig] = parts;
  if (!B64URL_RE.test(body) || !B64URL_RE.test(sig)) return null;

  const expected = hmac(secret, "m1." + body);
  let given;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(given, expected)) return null;

  let payload;
  try {
    const json = Buffer.from(body, "base64url").toString("utf8");
    if (json.length > 256) return null;
    payload = JSON.parse(json);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  if (payload.v !== VERSION) return null;
  if (typeof payload.p !== "string" || payload.p !== path) return null;
  if (typeof payload.s !== "string" || !HEX16_RE.test(payload.s)) return null;
  if (!Number.isInteger(payload.b) || payload.b < MIN_BITS || payload.b > MAX_BITS) return null;
  if (typeof payload.e !== "number" || !Number.isFinite(payload.e)) return null;
  if (payload.e * 1000 <= now) return null;
  if (typeof payload.u !== "string" || !HEX8_RE.test(payload.u)) return null;
  if (payload.u !== uaTag(ua)) return null;
  return payload;
}

/** Hash rule: sha256(seed + ":" + nonce) has at least `bits` leading zero bits. */
function verifyNonce(seed, bits, nonce) {
  if (typeof seed !== "string" || !HEX16_RE.test(seed)) return false;
  if (!Number.isInteger(bits) || bits < MIN_BITS || bits > 32) return false;
  const n = typeof nonce === "number" ? String(nonce) : nonce;
  if (typeof n !== "string" || !NONCE_RE.test(n)) return false;
  const digest = sha256hex(seed + ":" + n);
  const head = parseInt(digest.slice(0, 8), 16);
  return (head >>> (32 - bits)) === 0;
}

/** Find a valid nonce (Node side helper, also used by tests). */
function solve(seed, bits) {
  for (let n = 0; n < 1e12; n++) {
    const digest = sha256hex(seed + ":" + n);
    if ((parseInt(digest.slice(0, 8), 16) >>> (32 - bits)) === 0) return String(n);
  }
  throw new Error("No nonce found");
}

/**
 * Pure synchronous JS setting: SHA-256 + solvePow(seed, bits, cb), safe to
 * inline into pages and to run in a node:vm sandbox. Inputs are ASCII.
 */
const INLINE_SOLVER = `
(function (global) {
var K256 = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
];
function ror(x, n) { return (x >>> n) | (x << (32 - n)); }
var W256 = new Array(64);
/* Single-block SHA-256 for inputs of at most 55 ASCII characters. */
function sha256words(str) {
  var len = str.length, i, w = W256;
  for (i = 0; i < 16; i++) w[i] = 0;
  for (i = 0; i < len; i++) w[i >> 2] |= (str.charCodeAt(i) & 255) << (24 - (i & 3) * 8);
  w[len >> 2] |= 0x80 << (24 - (len & 3) * 8);
  w[15] = len * 8;
  for (i = 16; i < 64; i++) {
    var s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
    var s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
  for (i = 0; i < 64; i++) {
    var S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
    var ch = (e & f) ^ (~e & g);
    var t1 = (h + S1 + ch + K256[i] + w[i]) | 0;
    var S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
    var maj = (a & b) ^ (a & c) ^ (b & c);
    var t2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  return [
    (h0 + a) | 0, (h1 + b) | 0, (h2 + c) | 0, (h3 + d) | 0,
    (h4 + e) | 0, (h5 + f) | 0, (h6 + g) | 0, (h7 + h) | 0
  ];
}
function sha256hex(str) {
  var parts = sha256words(str), out = "", k;
  for (k = 0; k < 8; k++) out += ("00000000" + (parts[k] >>> 0).toString(16)).slice(-8);
  return out;
}
function solvePow(seed, bits, cb) {
  var n = 0;
  function step() {
    var end = n + 4096;
    for (; n < end; n++) {
      var h0 = sha256words(seed + ":" + n)[0] >>> 0;
      if ((h0 >>> (32 - bits)) === 0) { cb(String(n)); return; }
    }
    setTimeout(step, 0);
  }
  step();
}
function decodeChallenge(c) {
  var body = c.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  while (body.length % 4) body += "=";
  return JSON.parse(atob(body));
}
global.sha256hex = sha256hex;
global.solvePow = solvePow;
global.decodeChallenge = decodeChallenge;
})(typeof window !== "undefined" ? window : this);
`;

module.exports = {
  VERSION,
  MIN_BITS,
  MAX_BITS,
  INLINE_SOLVER,
  bucketStart,
  uaTag,
  signChallenge,
  verifyChallenge,
  verifyNonce,
  solve,
  sha256hex,
};
