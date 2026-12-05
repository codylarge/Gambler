# Gambler

Multiplayer casino web app.

## Stack
- **client/** — React 19 + Vite + TypeScript + Tailwind CSS v4, React Router
- **server/** — Node + Express 5 + Socket.IO (realtime), Drizzle ORM + SQLite
- Auth: username + password (bcrypt-hashed), session kept in an httpOnly cookie (JWT)

## Run
```sh
npm install
npm run dev
```
Open http://localhost:5173. The API/socket server runs on :3001 and Vite proxies to it.

## Share it publicly (Cloudflare Tunnel)
```sh
npm run share
```
Builds the client, starts the server on :3001 (which serves the whole site), and opens a free
Cloudflare quick tunnel. Look for the `https://<random-words>.trycloudflare.com` URL in the output
and send it to friends. The URL changes every time you run it, and the site is only up while this
command (and your PC) is running. Requires `cloudflared` (`winget install Cloudflare.cloudflared`).

`npm start` runs the production server without a tunnel.

## Moving to another host (e.g. Oracle Cloud VM)
Copy the project plus the `server/data/` folder (database + session secret) to the machine, then
`npm install && npm start`. Either keep using `cloudflared` there or open port 3001 / put a reverse
proxy in front. Nothing in the code is host-specific.

The SQLite database lives at `server/data/gambler.db` and is created/migrated automatically on server start.

## Changing the database schema
1. Edit `server/src/db/schema.ts`
2. `npm run db:generate` (creates a migration in `server/drizzle/`)
3. Restart the server — migrations apply automatically

`npm run db:studio` opens a browser UI to view/edit the data.

## Assets
Card SVGs and chip images are in `client/public/assets/{cards,chips}` and are served at `/assets/...`.
