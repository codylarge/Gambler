import compression from "compression";
import cookieParser from "cookie-parser";
import express from "express";
import { desc } from "drizzle-orm";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authRouter, publicUser } from "./auth.js";
import { db } from "./db/index.js";
import { users } from "./db/schema.js";
import { setupRealtime } from "./realtime.js";

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.use(compression()); // gzip responses (card SVGs shrink a lot)
app.use(express.json());
app.use(cookieParser());

app.use("/api/auth", authRouter);

app.get("/api/leaderboard", (_req, res) => {
  const top = db.select().from(users).orderBy(desc(users.netTotal)).limit(10).all();
  res.json({ players: top.map(publicUser) });
});

// ---- Serve the built client (production) ----
// After `npm run build`, the server hosts the whole site on one port, so a
// tunnel or reverse proxy only has to point at this process.
const clientDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
if (existsSync(clientDist)) {
  app.use(
    express.static(clientDist, {
      // Hashed build files and images can be cached; index.html must always be fresh.
      setHeaders: (res, file) => {
        if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
        else if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=604800");
      },
    }),
  );
  // Any non-API route falls through to the React app (client-side routing).
  app.get(/^(?!\/(api|socket\.io)\/).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

const httpServer = createServer(app);

// ---- Realtime (Socket.IO): public rooms, online list ----
setupRealtime(httpServer);

httpServer.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\nPort ${PORT} is already in use. Another copy of the server is probably running ` +
        `(e.g. "npm run dev" in another terminal). Stop it with Ctrl+C and try again.\n`,
    );
    process.exit(1);
  }
  throw err;
});

httpServer.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
