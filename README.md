# Gambler

Multiplayer casino web app.

## Stack
- **client/** — React 19 + Vite + TypeScript + Tailwind CSS v4, React Router
- **server/** — Node + Express 5 + Socket.IO (realtime), Drizzle ORM + SQLite
- Auth: username + password (bcrypt-hashed), session kept in an httpOnly cookie (JWT)
