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

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SENTENCE_END = /[.!?]$/;
const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

/** Deterministic sfc32 PRNG. Returns a function () => [0,1). */
function makeRng(seedInput) {
  const hex = crypto.createHash("sha256").update(String(seedInput)).digest("hex");
  let a = parseInt(hex.slice(0, 8), 16);
  let b = parseInt(hex.slice(8, 16), 16);
  let c = parseInt(hex.slice(16, 24), 16);
  let d = parseInt(hex.slice(24, 32), 16) || 1;
  function next() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  // warm up
  for (let i = 0; i < 12; i++) next();
  next.int = (max) => Math.floor(next() * max);
  return next;
}

function tokenize(text) {
  return String(text).split(/\s+/).filter(Boolean);
}

function train(text) {
  const tokens = tokenize(text);
  const order3 = new Map();
  const order2 = new Map();
  const starters3 = new Set();
  const starters2 = new Set();

  for (let i = 0; i + 2 < tokens.length; i++) {
    const k2 = tokens[i] + " " + tokens[i + 1];
    if (i + 2 < tokens.length) {
      if (!order2.has(k2)) order2.set(k2, []);
      order2.get(k2).push(tokens[i + 2]);
    }
    if (i + 3 < tokens.length) {
      const k3 = tokens[i] + " " + tokens[i + 1] + " " + tokens[i + 2];
      if (!order3.has(k3)) order3.set(k3, []);
      order3.get(k3).push(tokens[i + 3]);
    }
    const prevOk = i === 0 || SENTENCE_END.test(tokens[i - 1]);
    if (prevOk) {
      if (i + 2 < tokens.length) starters2.add(k2);
      if (i + 3 < tokens.length) starters3.add(tokens[i] + " " + tokens[i + 1] + " " + tokens[i + 2]);
    }
  }

  // Word pool of clean tokens for anchor phrases and titles.
  const pool = [];
  for (const t of tokens) {
    const w = t.toLowerCase().replace(/[^a-z]/g, "");
    if (w.length >= 3 && w.length <= 12) pool.push(w);
  }

  return {
    tokens,
    order3,
    order2,
    starters3: [...starters3],
    starters2: [...starters2],
    pool,
  };
}

function pick(arr, rng) {
  return arr[rng.int(arr.length)];
}

function sentenceEnds(tok) {
  return SENTENCE_END.test(tok);
}

function cleanJoin(tokens) {
  let s = tokens.join(" ");
  s = s.replace(/\s+([.,!?;:])/g, "$1");
  s = s.replace(/^([a-z])/, (m, c) => c.toUpperCase());
  if (!sentenceEnds(s)) s += ".";
  return s;
}

/** Generate one sentence between minTokens (inclusive, approx) and maxTokens words. */
function generateSentence(model, rng, maxTokens = 22, minTokens = 8) {
  const starters = model.starters3.length ? model.starters3 : model.starters2;
  if (!starters.length) return "The archive is quiet.";
  let tokens = pick(starters, rng).split(" ");
  if (tokens.length > maxTokens) tokens = tokens.slice(0, maxTokens);
  let guard = 0;
  while (tokens.length < maxTokens && guard++ < 200) {
    const last3 = tokens.slice(-3).join(" ");
    const last2 = tokens.slice(-2).join(" ");
    let candidates = model.order3.get(last3);
    if (!candidates) candidates = model.order2.get(last2);
    if (!candidates) {
      const restart = pick(starters, rng).split(" ");
      tokens.push(...restart);
      continue;
    }
    tokens.push(pick(candidates, rng));
    if (tokens.length >= minTokens && sentenceEnds(tokens[tokens.length - 1])) break;
  }
  if (tokens.length > maxTokens) tokens = tokens.slice(0, maxTokens);
  return cleanJoin(tokens);
}

/** Generate one paragraph of between minWords and maxWords words. */
function generateParagraph(model, rng, wordsRange = [60, 160]) {
  const [minWords, maxWords] = wordsRange;
  const out = [];
  let count = 0;
  let guard = 0;
  while (count < minWords && guard++ < 200) {
    const remaining = maxWords - count;
    const maxTokens = Math.max(1, Math.min(22, remaining));
    const minTokens = Math.min(8, maxTokens);
    let sentence = generateSentence(model, rng, maxTokens, minTokens);
    let words = sentence.split(" ");
    if (count + words.length > maxWords) {
      words = words.slice(0, Math.max(1, maxWords - count));
      sentence = cleanJoin(words);
      words = sentence.split(" ");
      if (count + words.length > maxWords) words = words.slice(0, maxWords - count);
    }
    out.push(count + words.length > maxWords ? cleanJoin(words) : sentence);
    count += words.length;
  }
  return out.join(" ");
}

function generateParagraphs(model, countRange, wordsRange, rng) {
  const [minCount, maxCount] = Array.isArray(countRange) ? countRange : [countRange, countRange];
  const n = minCount + rng.int(maxCount - minCount + 1);
  const paragraphs = [];
  for (let i = 0; i < n; i++) paragraphs.push(generateParagraph(model, rng, wordsRange));
  return paragraphs;
}

/** Short 2-5 word phrase for anchor text, drawn from the corpus vocabulary. */
function phrase(model, rng) {
  const n = 2 + rng.int(4);
  const out = [];
  for (let i = 0; i < n; i++) out.push(pick(model.pool, rng));
  const s = out.join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const cache = new Map();
const DEFAULT_CORPUS = path.join(__dirname, "corpus.txt");

function getModel(corpusPath) {
  const key = corpusPath ? path.resolve(corpusPath) : DEFAULT_CORPUS;
  if (!cache.has(key)) {
    const text = fs.readFileSync(key, "utf8");
    cache.set(key, train(text));
  }
  return cache.get(key);
}

module.exports = {
  makeRng,
  tokenize,
  train,
  generateSentence,
  generateParagraph,
  generateParagraphs,
  phrase,
  getModel,
  SENTENCE_SPLIT,
};
