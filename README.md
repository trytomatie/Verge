# Verge

A web virtual tabletop for D&D 5e that plays like Baldur's Gate 3, with a pixel-art SNES-style look and
an optional AI dungeon master. Players join with a link and a password; nothing to install.

Status: early work on milestone 1 (see `HANDOFF.md`).

## Start

Needs Node.js 24 or newer.

```
npm install
npm run dev            # development: one server with live reload, http://localhost:8090
npm run build && npm start   # normal use
npm start -- --tunnel  # also opens a Cloudflare link for players over the internet
```

The first start writes `verge.config.json` with the table password, the DM key and the AI token, and
prints the links:

- **Players** open the server link, type the password and their name, and pick their character.
- **The DM** opens `/dm?key=<dmKey>` once; the browser remembers it.

For the tunnel, install cloudflared once: `winget install --id Cloudflare.cloudflared`.

`verge.config.json` holds passwords: never share or commit it. The game saves itself to `saves/`.
