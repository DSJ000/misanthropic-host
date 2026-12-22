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

const { clientIp } = require("./auth");

const PORTAL_PATHS = new Set([
  "/login",
  "/signup",
  "/logout",
  "/portal",
  "/portal/",
  "/portal/stats.json",
  "/_misanthropic/stats",
]);

function isPortalPath(pathname) {
  return PORTAL_PATHS.has(pathname);
}

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInt(value) {
  return Math.round(Number(value) || 0).toLocaleString("en-US");
}

function formatBytes(value) {
  const n = Number(value) || 0;
  if (n < 1024) return formatInt(n) + " B";
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let size = n / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return size.toFixed(size >= 10 ? 1 : 2) + " " + units[unit];
}

function formatDuration(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  const seconds = Math.floor(total / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (days) return days + "d " + hours + "h " + minutes + "m";
  if (hours) return hours + "h " + minutes + "m " + secs + "s";
  if (minutes) return minutes + "m " + secs + "s";
  if (seconds) return seconds + "s";
  return total + "ms";
}

function readBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const err = new Error("too large");
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseForm(body) {
  const params = new URLSearchParams(body);
  const out = {};
  for (const [key, value] of params.entries()) out[key] = value;
  return out;
}

function isHttps(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (proto) return proto === "https";
  return Boolean(req.socket && req.socket.encrypted);
}

function send(res, status, headers, body, method) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body == null ? "" : String(body), "utf8");
  res.writeHead(status, { ...headers, "Content-Length": String(buf.length), "Cache-Control": "no-store" });
  res.end(method === "HEAD" ? undefined : buf);
}

function redirect(res, location, extraHeaders = {}) {
  res.writeHead(303, { Location: location, "Cache-Control": "no-store", ...extraHeaders });
  res.end();
}

function layout({ title, body, session }) {
  const nav = session
    ? `<nav><a href="/portal">Stats</a><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><button type="submit">Log out</button></form></nav>`
    : `<nav><a href="/login">Log in</a><a href="/signup">Sign up</a></nav>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #f4f1ea; color: #1f1c17; }
    header, main, footer { max-width: 1080px; margin: 0 auto; padding: 1rem 1.25rem; }
    header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; border-bottom: 1px solid #ddd4c4; }
    header strong { letter-spacing: .04em; }
    nav { display: flex; gap: .8rem; align-items: center; }
    nav a { color: #2b4a6f; }
    nav form { margin: 0; }
    nav button, button, input[type=submit] { font: inherit; cursor: pointer; }
    h1 { font-size: 1.6rem; margin: 1.2rem 0 .4rem; }
    h2 { font-size: 1.05rem; margin: 1.6rem 0 .6rem; }
    p.lead { color: #5c564c; margin-top: 0; }
    .card { background: #fff; border: 1px solid #e2d9c8; border-radius: 10px; padding: 1rem 1.1rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .8rem; }
    .metric { background: #fff; border: 1px solid #e2d9c8; border-radius: 10px; padding: .9rem 1rem; }
    .metric span { display: block; color: #6a6358; font-size: .82rem; }
    .metric strong { display: block; font-size: 1.35rem; margin-top: .2rem; }
    label { display: block; margin: .8rem 0 .25rem; }
    input[type=text], input[type=password] { width: 100%; max-width: 28rem; padding: .5rem .6rem; font: inherit; }
    .error { color: #8a1f1f; }
    .table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
    table { width: 100%; border-collapse: collapse; background: #fff; }
    th, td { text-align: left; padding: .45rem .55rem; border-bottom: 1px solid #ece4d6; vertical-align: top; white-space: nowrap; }
    th { font-size: .82rem; color: #6a6358; font-weight: 600; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    td.ua { white-space: normal; }
    .bars { display: flex; align-items: flex-end; gap: 3px; height: 120px; padding: .4rem 0; }
    .bars i { flex: 1; background: #3d5f86; min-height: 2px; border-radius: 2px 2px 0 0; }
    .muted { color: #6a6358; font-size: .9rem; }
    .scroll-hint { display: none; }
    @media (max-width: 640px) {
      .scroll-hint { display: block; }
    }
    footer { color: #6a6358; font-size: .85rem; }
    .ua { word-break: break-all; font-family: ui-monospace, monospace; font-size: .85rem; }
  </style>
</head>
<body>
  <header>
    <strong>Misanthropic stats</strong>
    ${nav}
  </header>
  <main>
    ${body}
  </main>
  <footer>Global crawler tarpit statistics for this host. Unofficial software, not affiliated with Anthropic, PBC.</footer>
</body>
</html>`;
}

function formPage({ title, action, error, session, signupCodeRequired, mode }) {
  const extra =
    mode === "signup"
      ? `<label for="confirm">Confirm password</label>
         <input id="confirm" name="confirm" type="password" autocomplete="new-password" required>
         ${
           signupCodeRequired
             ? `<label for="code">Sign-up code</label><input id="code" name="code" type="password" required>`
             : ""
         }`
      : "";
  const csrf = session ? `<input type="hidden" name="csrf" value="${esc(session.csrf)}">` : "";
  const body = `
    <h1>${esc(title)}</h1>
    <p class="lead">${mode === "signup" ? "Create an account to view global tarpit statistics." : "Log in to view global tarpit statistics."}</p>
    <div class="card">
      ${error ? `<p class="error">${esc(error)}</p>` : ""}
      <form method="post" action="${esc(action)}">
        ${csrf}
        <label for="username">Username</label>
        <input id="username" name="username" type="text" autocomplete="username" required minlength="3" maxlength="32">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="${mode === "signup" ? "new-password" : "current-password"}" required minlength="10" maxlength="200">
        ${extra}
        <p><button type="submit">${mode === "signup" ? "Sign up" : "Log in"}</button></p>
      </form>
    </div>`;
  return layout({ title, body, session: null });
}

function barChart(rows, key) {
  const max = Math.max(1, ...rows.map((row) => Number(row[key]) || 0));
  return `<div class="bars" role="img" aria-label="Activity chart">${rows
    .map((row) => {
      const value = Number(row[key]) || 0;
      const height = Math.max(2, Math.round((value / max) * 100));
      return `<i title="${esc(row.key)}: ${esc(formatInt(value))}" style="height:${height}%"></i>`;
    })
    .join("")}</div>`;
}

function dashboardPage(session, snap, hours, days) {
  const t = snap.totals;
  const d = snap.derived;
  const metrics = [
    ["Crawlers stopped at gate", formatInt(d.crawlersStopped)],
    ["Crawler time wasted", formatDuration(d.timeWastedMs)],
    ["Pages wasted", formatInt(d.pagesWasted)],
    ["Bytes served to crawlers", formatBytes(d.bytesServed)],
    ["Proof-of-work solves", formatInt(d.powOk)],
    ["Proof-of-work failures", formatInt(d.powFail)],
    ["Gate hits", formatInt(t.gate)],
    ["Maze hits", formatInt(t.maze)],
    ["Junk hits", formatInt(t.junk)],
    ["Sitemap hits", formatInt(t.sitemap)],
    ["Crawler requests", formatInt(d.crawlerRequests)],
    ["Robots.txt hits", formatInt(t.robots)],
  ];
  const agentRows = snap.agents.length
    ? snap.agents
        .map((row) => `<tr><td class="ua">${esc(row.ua)}</td><td class="num">${esc(formatInt(row.count))}</td></tr>`)
        .join("")
    : `<tr><td colspan="2" class="muted">No crawler user agents recorded yet.</td></tr>`;

  const hourRows = hours
    .map(
      (row) =>
        `<tr><td>${esc(row.key.replace("T", " "))}:00</td><td class="num">${esc(formatInt(row.gate))}</td><td class="num">${esc(formatInt(row.maze))}</td><td class="num">${esc(formatInt(row.pagesWasted))}</td><td class="num">${esc(formatDuration(row.timeWastedMs))}</td></tr>`,
    )
    .join("");
  const dayRows = days
    .map(
      (row) =>
        `<tr><td>${esc(row.key)}</td><td class="num">${esc(formatInt(row.gate))}</td><td class="num">${esc(formatInt(row.maze))}</td><td class="num">${esc(formatInt(row.pagesWasted))}</td><td class="num">${esc(formatDuration(row.timeWastedMs))}</td></tr>`,
    )
    .join("");

  const since = t.since ? new Date(t.since).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC") : "unknown";
  const body = `
    <h1>Global tarpit statistics</h1>
    <p class="lead">Signed in as ${esc(session.username)}. Totals cover every crawler request this host has handled since ${esc(since)}.</p>
    <div class="grid">
      ${metrics.map(([label, value]) => `<div class="metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}
    </div>
    <h2>Stage bytes</h2>
    <div class="grid">
      <div class="metric"><span>Gate</span><strong>${esc(formatBytes(t.bytesGate))}</strong></div>
      <div class="metric"><span>Maze</span><strong>${esc(formatBytes(t.bytesMaze))}</strong></div>
      <div class="metric"><span>Junk</span><strong>${esc(formatBytes(t.bytesJunk))}</strong></div>
      <div class="metric"><span>Sitemap</span><strong>${esc(formatBytes(t.bytesSitemap))}</strong></div>
    </div>
    <h2>Last 24 hours</h2>
    <div class="card">
      ${barChart(hours, "pagesWasted")}
      <p class="muted">Bars show pages wasted per hour.</p>
      <p class="muted scroll-hint">Scroll sideways to see every column.</p>
      <div class="table-wrap">
      <table>
        <thead><tr><th>Hour (UTC)</th><th class="num">Gate</th><th class="num">Maze</th><th class="num">Pages wasted</th><th class="num">Time wasted</th></tr></thead>
        <tbody>${hourRows}</tbody>
      </table>
      </div>
    </div>
    <h2>Last 30 days</h2>
    <div class="card">
      ${barChart(days, "pagesWasted")}
      <p class="muted">Bars show pages wasted per day.</p>
      <p class="muted scroll-hint">Scroll sideways to see every column.</p>
      <div class="table-wrap">
      <table>
        <thead><tr><th>Day (UTC)</th><th class="num">Gate</th><th class="num">Maze</th><th class="num">Pages wasted</th><th class="num">Time wasted</th></tr></thead>
        <tbody>${dayRows}</tbody>
      </table>
      </div>
    </div>
    <h2>Crawler user agents</h2>
    <div class="card">
      <div class="table-wrap">
      <table>
        <thead><tr><th>User agent</th><th class="num">Hits</th></tr></thead>
        <tbody>${agentRows}</tbody>
      </table>
      </div>
    </div>
    <p class="muted">Passed-through non-crawler requests: ${esc(formatInt(t.passed))}. JSON: <a href="/portal/stats.json">/portal/stats.json</a>.</p>`;
  return layout({ title: "Global tarpit statistics", body, session });
}

function statsPayload(statsStore) {
  const snap = statsStore.snapshot();
  return {
    ...snap.totals,
    timeWastedMs: Math.round(snap.totals.timeWastedMs),
    derived: snap.derived,
    hourly: statsStore.recentHours(48),
    daily: statsStore.recentDays(90),
    updatedAt: snap.updatedAt,
  };
}

async function handlePortal(req, res, { auth, statsStore }) {
  const url = req.url ?? "/";
  const pathname = url.split("?")[0];
  const method = req.method || "GET";
  const session = auth.getSession(req);
  const secure = isHttps(req);

  const setSessionCookie = (sessionId) => ({
    "Set-Cookie": auth.cookieHeader(auth.COOKIE, sessionId, {
      maxAgeSec: auth.SESSION_TTL_MS / 1000,
      secure,
    }),
  });
  const clearSessionCookie = () => ({
    "Set-Cookie": auth.cookieHeader(auth.COOKIE, "", { secure, clear: true }),
  });

  if (pathname === "/logout") {
    if (method !== "POST") return redirect(res, session ? "/portal" : "/login");
    let form = {};
    try {
      form = parseForm(await readBody(req));
    } catch (err) {
      return send(res, err.status || 400, { "Content-Type": "text/plain; charset=utf-8" }, "bad request", method);
    }
    if (session && !auth.csrfOk(session, form.csrf)) {
      return send(res, 403, { "Content-Type": "text/plain; charset=utf-8" }, "forbidden", method);
    }
    auth.destroySession(req);
    return redirect(res, "/login", clearSessionCookie());
  }

  if (pathname === "/login" || pathname === "/signup") {
    if (session && (method === "GET" || method === "HEAD")) return redirect(res, "/portal");
    if (method === "GET" || method === "HEAD") {
      const html = formPage({
        title: pathname === "/signup" ? "Sign up" : "Log in",
        action: pathname,
        session,
        signupCodeRequired: auth.signupCodeRequired,
        mode: pathname === "/signup" ? "signup" : "login",
      });
      return send(res, 200, { "Content-Type": "text/html; charset=utf-8" }, html, method);
    }
    if (method !== "POST") {
      return send(res, 405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD, POST" }, "method not allowed", method);
    }
    let form = {};
    try {
      form = parseForm(await readBody(req));
    } catch (err) {
      return send(res, err.status || 400, { "Content-Type": "text/plain; charset=utf-8" }, "bad request", method);
    }
    const ip = clientIp(req);
    const result =
      pathname === "/signup"
        ? await auth.signup({
            username: form.username,
            password: form.password,
            confirm: form.confirm,
            code: form.code,
            ip,
          })
        : await auth.login({ username: form.username, password: form.password, ip });
    if (!result.ok) {
      const html = formPage({
        title: pathname === "/signup" ? "Sign up" : "Log in",
        action: pathname,
        error: result.error,
        signupCodeRequired: auth.signupCodeRequired,
        mode: pathname === "/signup" ? "signup" : "login",
      });
      return send(res, 400, { "Content-Type": "text/html; charset=utf-8" }, html, method);
    }
    return redirect(res, "/portal", setSessionCookie(result.session.cookie));
  }

  if (!session) {
    if (pathname === "/portal/stats.json" || pathname === "/_misanthropic/stats") {
      return send(res, 401, { "Content-Type": "application/json; charset=utf-8" }, JSON.stringify({ error: "login required" }), method);
    }
    return redirect(res, "/login");
  }

  if (pathname === "/portal/stats.json" || pathname === "/_misanthropic/stats") {
    if (method !== "GET" && method !== "HEAD") {
      return send(res, 405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" }, "method not allowed", method);
    }
    return send(
      res,
      200,
      { "Content-Type": "application/json; charset=utf-8" },
      JSON.stringify(statsPayload(statsStore)),
      method,
    );
  }

  if (pathname === "/portal" || pathname === "/portal/") {
    if (method !== "GET" && method !== "HEAD") {
      return send(res, 405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" }, "method not allowed", method);
    }
    statsStore.flush();
    const html = dashboardPage(session, statsStore.snapshot(), statsStore.recentHours(24), statsStore.recentDays(30));
    return send(res, 200, { "Content-Type": "text/html; charset=utf-8" }, html, method);
  }

  return send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "not found", method);
}

module.exports = {
  PORTAL_PATHS,
  isPortalPath,
  handlePortal,
};
