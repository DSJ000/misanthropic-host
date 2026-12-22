# Misanthropic™ VPS host

Unofficial hosted tarpit for a VPS. Other websites keep their own URL and
reverse-proxy only Claude crawler requests here. Humans stay on the real site.

**Not affiliated** with Anthropic, PBC. Anthropic, Claude, ClaudeBot,
Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.

This process is the heavy part: proof of work, maze pages, drip-feed, sitemap
bait, and logs. A Cloudflare Worker on each participating site only forwards
matching crawler requests.

## Run on a VPS

Needs Node.js 22+ and an always-on machine. A free VPS is enough for a demo or
a few small sites.

```sh
git clone <this-repo> /opt/misanthropic
cd /opt/misanthropic
npm ci --omit=dev

export PORT=4100
export MODE=tarpit
export LOG=1
export DRIP=1
export TARPIT_SECRET='long-random-hmac-secret'
export PROXY_SECRET='long-random-proxy-secret'

node vps/server.js
```

Check it:

```sh
curl -i http://127.0.0.1:4100/healthz
curl -i -A ClaudeBot -H "X-Misanthropic-Proxy: $PROXY_SECRET" \
  -H "X-Forwarded-Host: example.com" \
  -H "X-Forwarded-For: 203.0.113.10" \
  http://127.0.0.1:4100/
```

Put TLS in front with nginx or Caddy. Point a hostname such as
`tarpit.yourdomain.com` at the VPS. Keep `proxy_buffering off` if you use drip.

A sample systemd unit is in [`misanthropic.service`](misanthropic.service).
Change the secrets and paths before enabling it.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4100` | Listen port (`SERVER_PORT` is used if `PORT` is not set) |
| `HOST` | `0.0.0.0` | Listen address |
| `MODE` | `tarpit` | `tarpit` or `deny` |
| `LOG` | `1` | Log Claude hits, pages wasted, and time wasted |
| `DRIP` | `1` | Slow chunked tarpit responses |
| `AUTO_UPDATE` | `1` | Refresh Anthropic's published crawler list |
| `USER_AGENTS` | `1` | Match Claude crawler user agents |
| `TARPIT_SECRET` | random | HMAC secret for challenges; set it on a VPS |
| `PROXY_SECRET` | empty | If set, require `X-Misanthropic-Proxy` on tarpit paths |
| `DATA_DIR` | `./data` | Accounts, sessions, and persisted statistics |
| `SESSION_SECRET` | generated | HMAC key for session cookies |
| `SIGNUP_CODE` | empty | If set, sign-up requires this code |

This copy defaults to the "full nastiest" tarpit settings. The active
values and the optional overrides (`POW_*`, `MAZE_*`, `DRIP_*`) are listed in
[`../HOSTING.txt`](../HOSTING.txt).

`GET /healthz` stays open for process checks. People can open `/login`,
`/signup`, and `/portal` without the proxy header. Other paths still need the
proxy secret when `PROXY_SECRET` is set. Crawler requests, including crawler
hits on portal paths, still receive the tarpit.

Logged-in people see global statistics at `/portal`. Accounts, sessions, and
stats are written under `DATA_DIR` and survive restarts.

The server trusts `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For`,
and `CF-Connecting-IP` so maze links and the fake sitemap stay on the original
site hostname. Only accept those headers from your Worker or reverse proxy.

## Point a Cloudflare site at this VPS

On the other website's Cloudflare account, deploy
[`cloudflare-worker.js`](cloudflare-worker.js) on that site's zone.

Worker variables:

- `TARPIT_ORIGIN` = `https://tarpit.yourdomain.com`
- `PROXY_SECRET` = the same secret as the VPS

The Worker:

- leaves `/robots.txt` on the real site
- forwards `ClaudeBot`, `Claude-User`, and `Claude-SearchBot` to this VPS
- returns the tarpit response on the original URL
- passes every other visitor through to the real origin

Cloudflare Free can run that Worker. Keep the Worker thin: it only proxies.
This VPS generates the tarpit pages.

## What this host does not do

- It does not serve the other website's real pages
- It does not change the visitor URL
- Direct browser visits that are not identified as crawlers get `404`, except
  for `/healthz` and the login/portal routes
