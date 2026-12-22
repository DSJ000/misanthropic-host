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
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const pow = require("../lib/pow.js");

const VECTOR_SHA_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

test("challenge signing, verification and tampering", () => {
  const secret = "test-secret";
  const path = "/notes/a-b";
  const ua = "ClaudeBot/1.0";
  const now = Date.UTC(2026, 11, 21, 12, 5, 0);

  const c = pow.signChallenge(secret, path, { bits: 18, ttlMs: 600000, now, ua });
  const p = pow.verifyChallenge(secret, c, { path, ua, now });
  assert.ok(p, "fresh challenge should verify");
  assert.equal(p.p, path);
  assert.equal(p.b, 18);
  assert.equal(p.v, 1);

  assert.equal(pow.verifyChallenge(secret, c, { path: "/other", ua, now }), null, "path mismatch");
  assert.equal(pow.verifyChallenge(secret, c, { path, ua: "ClaudeBot/2.0", now }), null, "ua mismatch");
  assert.equal(pow.verifyChallenge("wrong-secret", c, { path, ua, now }), null, "wrong secret");

  const [v, body, sig] = c.split(".");
  const flip = (s) => s.slice(0, -2) + (s.endsWith("AA") ? "BB" : "AA");
  assert.equal(pow.verifyChallenge(secret, `${v}.${flip(body)}.${sig}`, { path, ua, now }), null, "tampered payload");
  assert.equal(pow.verifyChallenge(secret, `${v}.${body}.${flip(sig)}`, { path, ua, now }), null, "tampered sig");
  assert.equal(pow.verifyChallenge(secret, "m2." + body + "." + sig, { path, ua, now }), null, "wrong version");
  assert.equal(pow.verifyChallenge(secret, "garbage", { path, ua, now }), null, "shape");
});

test("challenge expiry", () => {
  const secret = "s";
  const path = "/x";
  const ua = "";
  const now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const c = pow.signChallenge(secret, path, { bits: 18, ttlMs: 600000, now, ua });
  assert.ok(pow.verifyChallenge(secret, c, { path, ua, now: now + 5000 }));
  assert.ok(pow.verifyChallenge(secret, c, { path, ua, now: now + 3600000 + 500000 }));
  assert.equal(pow.verifyChallenge(secret, c, { path, ua, now: now + 3600000 + 700000 }), null);
});

test("hash rule conformance vector", () => {
  assert.equal(pow.sha256hex("abc"), VECTOR_SHA_ABC);
  assert.equal(pow.verifyNonce("9f2c4be1a0d7c365", 18, "51297"), true);
  assert.equal(pow.verifyNonce("9f2c4be1a0d7c365", 18, "51298"), false);
  assert.equal(pow.verifyNonce("9f2c4be1a0d7c365", 18, "not-a-number"), false);
});

test("solve() finds valid nonces across difficulty range", () => {
  for (const bits of [8, 12, 18]) {
    const seed = "9f2c4be1a0d7c365";
    const nonce = pow.solve(seed, bits);
    assert.match(nonce, /^[0-9]{1,12}$/);
    assert.equal(pow.verifyNonce(seed, bits, nonce), true, `bits=${bits}`);
  }
});

test("inline JS solver (node:vm) matches Node crypto", async () => {
  const seed = "9f2c4be1a0d7c365";
  const sandbox = {
    setTimeout,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(pow.INLINE_SOLVER, sandbox);

  assert.equal(vm.runInContext('sha256hex("abc")', sandbox), VECTOR_SHA_ABC);

  const nonce = await new Promise((resolve) => {
    sandbox.__cb = resolve;
    vm.runInContext(`solvePow("${seed}", 12, function (n) { __cb(n); })`, sandbox);
  });
  assert.equal(pow.verifyNonce(seed, 12, nonce), true);

  // decodeChallenge parses the signed payload the same way the page script does
  const c = pow.signChallenge("s", "/p", { bits: 12, now: 1700000000000, ua: "ua" });
  const decoded = vm.runInContext(`decodeChallenge(${JSON.stringify(c)})`, sandbox);
  assert.equal(decoded.p, "/p");
  assert.equal(decoded.b, 12);
});
