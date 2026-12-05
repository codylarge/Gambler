import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

const serverRoot = fileURLToPath(new URL("../../", import.meta.url));

mkdirSync(`${serverRoot}data`, { recursive: true });
// DB_FILE lets tests use a throwaway database.
const sqlite = new Database(process.env.DB_FILE ?? `${serverRoot}data/gambler.db`);
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite, { schema });

// Apply any pending migrations on startup so the DB is always up to date.
migrate(db, { migrationsFolder: `${serverRoot}drizzle` });
