# misanthropic-host

Private copy of the Misanthropic VPS tarpit server, preconfigured to the
"full nastiest" settings. Start with [`HOSTING.txt`](HOSTING.txt); the VPS and
Cloudflare Worker notes are in [`vps/README.md`](vps/README.md).

```sh
npm start
```

The server listens on 0.0.0.0, using `PORT`, or `SERVER_PORT` if `PORT` is not
set. `GET /healthz` returns `ok`.
