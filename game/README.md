# Booth game (نحلة نبع الصفا)

`index.html` is the whole game. `server.mjs` serves it and keeps one shared state
(prize stock, leaderboard, win codes) so many devices can play at the same time.
Opened as a plain file, the game still works on one device with local stock.

## Run locally

    cd game && npm install && ADMIN_PIN=1234 npm start     # http://localhost:8080

Without `DATABASE_URL` the state is written to `game/.state.json`.

## Deploy (Render)

Web service, root directory `game`, build `npm ci --omit=dev`, start `node server.mjs`,
health check `/healthz`. Environment variables:

- `DATABASE_URL`: Postgres connection string. Keeps the stock across restarts and sleeps.
- `ADMIN_PIN`: staff PIN for the hidden settings panel (tap the title five times).
- `DEFAULT_STOCK` (10) and `DEFAULT_GOAL` (900): optional.

## How a round works

1. `POST /api/start` returns a one-time token.
2. The device plays 45 seconds locally.
3. `POST /api/finish` with the token and score. The server rejects rounds shorter than
   42 s or scores above 4000, decrements the stock atomically and returns a win code.

The score is reported by the browser, so this is protection against casual cheating at a
table, not against a determined attacker. Staff verify the win code in the settings panel.

`game-qr.png` is a QR code for the deployed address; print it for the table.
