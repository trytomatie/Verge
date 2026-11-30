# Verge

**A browser tabletop for D&D 5e that plays like Baldur's Gate 3, in a pixel-art SNES look, with an optional AI dungeon master.**

Players join with a link and a password. Nothing to install, nothing to sign up for.

![A fight in Verge: initiative tracker, the battle map and the action hotbar](docs/images/fight.jpg)

---

## What it does

**Turn-based fights that feel like a video game.** Initiative, movement on a grid, a hotbar with attacks,
spells, bonus actions and reactions, and dice that roll themselves. The rules engine handles 5e combat so the
DM can focus on the story.

**A real DM screen.** Scenes and maps, NPCs and monsters, handouts, rewards, notes, a journal, undo and redo.
Everything the DM needs sits on one screen.

![The DM screen while exploring](docs/images/dm-screen.jpg)

**An AI dungeon master, if you want one.** Hook up your own Claude or Codex and let it run the whole table, help
as a co-DM, or just voice the NPCs. Verge starts the AI by itself whenever the table needs the DM, so no one has
to keep a chat window open. AI models can also take a seat as players.

**Join in seconds.** Players open the link, pick a character and play. Friends on the same Wi-Fi can join right
away, and a built-in Cloudflare tunnel gives everyone else an internet link with one click.

<p align="center"><img src="docs/images/join.png" width="420" alt="Picking a character when joining"></p>

**Made for streaming.** Verge reads your Twitch chat so viewers can vote at story forks, cheer the heroes on and
stir up trouble.

**Runs as a Windows app.** The DM can install Verge like a normal program; players still only need a browser.

![Close-up of the pixel-art battle map](docs/images/map-closeup.jpg)

---

## Try it

You need [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run build
npm start
```

Verge prints a player link, a table password and a DM link. Open the DM link, then send the player link and the
password to your friends. It ships with a small starter campaign, *Guild of Last Resort*.

Everything else (the AI DM, streaming, AI players, the Windows app, all DM tools) is explained in the
**[full manual](docs/MANUAL.md)**.

---

## How it's built

- **TypeScript** everywhere: a Node server that owns the game state and the rules, and a React client for the
  player and DM screens, talking over WebSockets
- **MCP server** so AI agents (Claude Code, Codex) can look at the table and act as DM or player
- **Electron** for the Windows app
- **Tests:** around 190 unit and rules test files plus Playwright end-to-end tests

### Built with AI

Verge was built by me together with AI coding assistants (Claude Code and Codex) in November 2026.
I set the direction, designed the features and the rules behaviour, reviewed the changes and playtested; the
assistants wrote most of the code. The project is as much an experiment in working with AI agents as it is a
tabletop.

---

## Credits

Sound effects are built from the libraries listed in [`assets/sfx/CREDITS.md`](assets/sfx/CREDITS.md).
