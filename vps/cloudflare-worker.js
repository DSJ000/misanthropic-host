/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 *
 * Example Cloudflare Worker for a site that wants crawler traffic tarpitted
 * on a hosted VPS while keeping the site's own URL.
 *
 * Set Worker secrets / vars:
 *   TARPIT_ORIGIN=https://tarpit.example-vps.net
 *   PROXY_SECRET=same value as the VPS PROXY_SECRET
 */

const CRAWLER = /(?:^|[^a-z0-9_-])(?:ClaudeBot|Claude-User|Claude-SearchBot)(?![a-z0-9_-])/i;

function isCrawler(request) {
  const ua = request.headers.get("user-agent") || "";
  return CRAWLER.test(ua);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Keep robots.txt on the real site so opt-out rules stay readable.
    if (url.pathname === "/robots.txt" || !isCrawler(request) || !env.TARPIT_ORIGIN) {
      return fetch(request);
    }

    const target = new URL(url.pathname + url.search, env.TARPIT_ORIGIN);
    const headers = new Headers(request.headers);
    headers.set("X-Forwarded-Host", url.host);
    headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
    const clientIp = request.headers.get("CF-Connecting-IP");
    if (clientIp) headers.set("X-Forwarded-For", clientIp);
    if (env.PROXY_SECRET) headers.set("X-Misanthropic-Proxy", env.PROXY_SECRET);

    return fetch(target, {
      method: request.method,
      headers,
      redirect: "manual",
    });
  },
};
