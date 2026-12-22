/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

declare function misanthropic(options?: misanthropic.Options): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void;

declare namespace misanthropic {
  interface EscalateOptions {
    /** Crawler requests (gate hits + served pages) from one IP before difficulty rises. Default: 10. */
    after?: number;
    /** Bits added per escalation step. Default: 1. */
    stepBits?: number;
    /** Difficulty ceiling in bits (bits..28). Default: max(22, pow.bits). */
    maxBits?: number;
  }

  interface PowOptions {
    /** Leading zero bits required. Default: 18. Range: 8..28. */
    bits?: number;
    /** Challenge lifetime in ms. Default: 600000. */
    ttlMs?: number;
    /** HMAC secret for challenge signing. Default: random per instance. */
    secret?: string;
    /** Per-IP difficulty escalation. Set false to keep difficulty constant. */
    escalate?: EscalateOptions | false;
  }

  interface MazeOptions {
    minLinks?: number;
    maxLinks?: number;
    /** Min/max Markov paragraphs per page. Default: [6, 12]. */
    paragraphs?: [number, number];
    /** Min/max words per paragraph. Default: [60, 160]. */
    wordsPerParagraph?: [number, number];
    /** Path to a text corpus for the Markov chain. */
    corpus?: string;
    /** Hidden random-character noise size as a ratio of text size. Default: 0.5. */
    noiseRatio?: number;
    /** Junk-sink pages. Set false to disable. */
    junk?: { bytes?: number } | false;
    /** Fake sitemap.xml served to crawlers (urls 1..50000). Set false to disable. */
    sitemap?: { urls?: number } | false;
    /** Hidden prompt-injection block in every page. Default: true. */
    poison?: boolean;
  }

  interface DripOptions {
    minMs?: number;
    maxMs?: number;
  }

  interface LogOptions {
    /** Set false to disable logging. Default: true when `log` is an object. */
    enabled?: boolean;
    /** Custom log sink. Default: `console.log`. */
    write?: (line: string) => void;
    /** Emit a totals line every N Claude hits. Default: 1. */
    summaryEvery?: number;
  }

  interface Options {
    /** Refresh Anthropic's public list in the background. Default: true. */
    autoUpdate?: boolean;
    /** Also treat Anthropic crawler user agents as crawlers. Default: true. */
    userAgents?: boolean;
    /** "deny" sends an empty 403 (v0.1 behavior). "tarpit" runs PoW + Markov maze. */
    mode?: "deny" | "tarpit";
    pow?: PowOptions;
    maze?: MazeOptions;
    /** Slow chunked body writes. Set false to disable. Default: 10000-65000 ms. */
    drip?: DripOptions | false;
    /** Expose GET /_misanthropic/stats in tarpit mode. Default: true. */
    stats?: boolean;
    /**
     * When false, GET /_misanthropic/stats is not served by the middleware.
     * Default: true. Hosts that put stats behind a login can set this false.
     */
    statsPublic?: boolean;
    /** Restore previously persisted tarpit counters. Used by the hosted server. */
    statsSeed?: Record<string, unknown>;
    /**
     * Log every identified Claude/Anthropic crawler hit, including pages wasted
     * and time wasted. Default: false. Pass true or an options object to enable.
     */
    log?: boolean | LogOptions;
  }
}

export = misanthropic;
