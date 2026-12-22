# misanthropic-host

Public copy of the Misanthropic VPS tarpit server, preconfigured to the
"full nastiest" settings. Start with [`HOSTING.txt`](HOSTING.txt); the VPS and
Cloudflare Worker notes are in [`vps/README.md`](vps/README.md).

```sh
npm start
```

The server listens on 0.0.0.0, using `PORT`, or `SERVER_PORT` if `PORT` is not
set. `GET /healthz` returns `ok`.

People can sign up at `/signup`, log in at `/login`, and view global crawler
statistics at `/portal`. Accounts, sessions, and statistics are stored in
`DATA_DIR` (default `./data`) so they survive restarts.

Crawler requests still receive the tarpit. `/healthz` stays open.

## Live hosted server

This server is running at <https://misanthropic-host-175b26.dockhold.app>.

- Statistics: sign up at <https://misanthropic-host-175b26.dockhold.app/signup>,
  log in at `/login`, then open `/portal`.
- Use it from your own site: deploy [`vps/cloudflare-worker.js`](vps/cloudflare-worker.js)
  as a Cloudflare Worker on your site's zone, set its `TARPIT_ORIGIN` to
  `https://misanthropic-host-175b26.dockhold.app`, leave `PROXY_SECRET` unset,
  and add a route such as `example.com/*`. See [`vps/README.md`](vps/README.md).
