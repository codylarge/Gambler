import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { Router, type Request, type Response, type NextFunction } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { db } from "./db/index.js";
import { GUEST_NAME } from "../../shared/games.js";
import { users, type User } from "./db/schema.js";

// Secret used to sign login cookies. Generated once and kept next to the DB,
// so sessions survive restarts and the file moves with the database.
const secretFile = fileURLToPath(new URL("../data/.session-secret", import.meta.url));
if (!process.env.JWT_SECRET && !existsSync(secretFile)) {
  writeFileSync(secretFile, randomBytes(32).toString("hex"));
}
const JWT_SECRET = process.env.JWT_SECRET ?? readFileSync(secretFile, "utf8").trim();
export const COOKIE_NAME = "gambler_session";
const SESSION_DAYS = 30;

const credentialsSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(20, "Username must be at most 20 characters")
    .regex(/^[a-zA-Z0-9_]+$/, "Username can only contain letters, numbers and _")
    .refine((u) => !GUEST_NAME.test(u), "Names like Guest1 are reserved for guests"),
  password: z.string().min(1, "Password is required").max(100),
});

/** The user shape that is safe to send to clients. */
export function publicUser(u: User) {
  return { id: u.id, username: u.username, netTotal: u.netTotal };
}

export function signSession(userId: number) {
  return jwt.sign({ uid: userId }, JWT_SECRET, { expiresIn: `${SESSION_DAYS}d` });
}

/** Returns the user id from a session token, or null if invalid. */
export function verifySession(token: string | undefined): number | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { uid: number };
    return payload.uid;
  } catch {
    return null;
  }
}

export function getUserById(id: number) {
  return db.select().from(users).where(eq(users.id, id)).get();
}

function findByUsername(username: string) {
  return db
    .select()
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`)
    .get();
}

function setSessionCookie(res: Response, userId: number) {
  res.cookie(COOKIE_NAME, signSession(userId), {
    httpOnly: true,
    sameSite: "lax",
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

export interface AuthedRequest extends Request {
  user?: User;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const uid = verifySession(req.cookies?.[COOKIE_NAME]);
  const user = uid ? getUserById(uid) : undefined;
  if (!user) return res.status(401).json({ error: "Not logged in" });
  req.user = user;
  next();
}

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { username, password } = parsed.data;

  if (findByUsername(username)) {
    return res.status(409).json({ error: "That username is already taken" });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  // The very first account is the admin.
  const isAdmin = !db.select({ id: users.id }).from(users).limit(1).get();
  const user = db.insert(users).values({ username, passwordHash, isAdmin }).returning().get();

  setSessionCookie(res, user.id);
  res.status(201).json({ user: publicUser(user) });
});

authRouter.post("/login", async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid username or password" });
  }
  const { username, password } = parsed.data;

  const user = findByUsername(username);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: "Invalid username or password" });
  }

  setSessionCookie(res, user.id);
  res.json({ user: publicUser(user) });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(COOKIE_NAME);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: publicUser(req.user!) });
});
