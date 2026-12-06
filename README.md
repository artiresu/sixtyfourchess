# SixtyFour

Spaced-repetition chess opening trainer, free Stockfish 18 WASM Chess.com/Lichess game review studio, live multi-line analysis board, and persistent mastery tracker.

## Features

- **Learn from Scratch**: Structured opening courses across 7 deep-theory flagship repertoires (White: Italian Game, Ruy Lopez, Queen's Gambit, Ponziani Opening; Black: Sicilian Najdorf, Caro-Kann, King's Indian) plus automatic lesson generation for custom/PGN openings. Features Lesson Briefs with tactical square highlights and animated previews, progressive 2-part chunking for 10–12 move lines, smart shared-prefix handling, active recall, and repair-and-confirm graduation into SRS.
- **Spaced-Repetition Review & Blitz 5s Drill**: Position-level FSRS/SM-2 scheduling with Smart-Jump vs. Full-Line modes, smart feedback distinguishing playable alternatives from mistakes, progressive hints, automatic grading with manual rating overrides, optional surprise deviation injection, and a 5-second Blitz Instinct Drill.
- **Free Chess.com & Lichess Game Review + Live Analysis Board**: Pull recent Chess.com/Lichess games or paste PGNs for unlimited in-browser Stockfish 18 review (Lite 7 MB or Full 108 MB multi-threaded NNUE) with accuracy %, move classifications (`!!`, `!`, `★`, `✓`, `B`, `?!`, `?`, `✕`, `??`), interactive advantage graph, Retry Mistake drills, and a live Top-3-line Free Analysis Board.
- **Stockfish 18 Scenarios & Play-Out Sparring**: 21 opening-trap & deviation puzzles graded live in-browser by Stockfish 18, plus Play-Out Sparring (`1200–2400 Elo` or `Max`) past move 12.
- **Progress & Repertoire Gap Finder**: Mastery tiers (`New` -> `Mastered`), 7-day review forecast, 28-day study consistency grid, priority trouble spots, and Lichess / Chess.com off-book deviation scanning.
- **Customizable Themes & PWA**: 6 app themes (Parchment, Ivory, Sakura, Dark study, Midnight, Forest), 6 board surfaces, 3 piece finishes, typography/corner/board-size/page-width controls, and Add-to-Home-Screen PWA support.

## Local Development

Requires **Node.js 22.13+ / 24+** (uses built-in `node:sqlite`).

```bash
npm run install:all
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend API (Express + SQLite): `http://localhost:3001`

## Production Build & Local Serve

```bash
npm run build
npm run start
```

Serves both the API and compiled frontend (including Stockfish WASM) on `http://localhost:3001`.

## Permanent Hosting

### Option A: Render Free ($0/mo via `render.yaml`)
1. Push this repo to GitHub.
2. In Render, choose **New -> Blueprint**, select your GitHub repo, and click **Apply** (uses `render.yaml` with `plan: free` and Docker runtime automatically).
3. *(Optional)* If you later want persistent SQLite storage across redeploys, switch `plan: starter` and uncomment the `disk:` block in `render.yaml`.

### Option B: Fly.io (`fly.toml`)
```bash
fly launch --no-deploy
fly volumes create sixtyfour_data --size 1
fly deploy
```

### Option C: Any Docker Host (Railway, VPS, Coolify)
```bash
docker build -t sixtyfour .
docker run -p 3001:3001 -v sixtyfour-data:/data sixtyfour
```
