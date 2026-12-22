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
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const markov = require("../lib/markov.js");
const maze = require("../lib/maze.js");

function words(s) {
  return s.split(/\s+/).filter(Boolean);
}

test("PRNG is deterministic", () => {
  const a = markov.makeRng("seed");
  const b = markov.makeRng("seed");
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
  assert.notEqual(markov.makeRng("seed2")(), markov.makeRng("seed")());
});

test("Markov paragraphs respect ranges and are deterministic", () => {
  const model = markov.getModel();
  const p1 = markov.generateParagraphs(model, [3, 3], [60, 160], markov.makeRng("page-a"));
  const p2 = markov.generateParagraphs(model, [3, 3], [60, 160], markov.makeRng("page-a"));
  const p3 = markov.generateParagraphs(model, [3, 3], [60, 160], markov.makeRng("page-b"));
  assert.deepEqual(p1, p2);
  assert.notDeepEqual(p1, p3);
  assert.equal(p1.length, 3);
  for (const para of p1) {
    const w = words(para);
    assert.ok(w.length >= 60 && w.length <= 160, `word count ${w.length} out of range`);
    assert.match(para, /\.$/);
    assert.match(para, /^[A-Z]/);
  }
});

test("custom corpus is used", () => {
  const dir = mkdtempSync(join(tmpdir(), "misanthropic-"));
  const file = join(dir, "corpus.txt");
  const text = Array.from({ length: 80 }, (_, i) => `Beta lamplight ${i} drifted over the quiet harbour wall.`).join(" ");
  writeFileSync(file, text);
  const model = markov.getModel(file);
  const para = markov.generateParagraphs(model, [1, 1], [20, 40], markov.makeRng("custom"))[0];
  assert.match(para, /lamplight|harbour|quiet|Beta/);
  const w = words(para);
  assert.ok(w.length >= 20 && w.length <= 40);
});

test("noise generator is deterministic and produces the requested volume", () => {
  const a = maze.noiseText(markov.makeRng("n"), 500);
  const b = maze.noiseText(markov.makeRng("n"), 500);
  assert.deepEqual(a, b);
  const total = a.join(" ").length;
  assert.ok(total >= 500, `noise too small: ${total}`);
  assert.ok(total <= 500 + 80, `noise overshoot: ${total}`);
  assert.match(a[0], /^[a-z0-9 ]+$/);
});
