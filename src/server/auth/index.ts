import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, loginTokens, providers, sessions, users } from '../db/schema';
import { hitRateLimit } from '../rate-limit';
import { sendMail } from '../mail';
import { loginLinkMail, invitationMail } from './mails';

export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
/** Verleng de sessie pas als er minstens zoveel van verstreken is (scheelt een schrijfactie per verzoek). */
const SESSION_REFRESH_MS = 10 * 60 * 1000;
export const SESSION_COOKIE = 'dssp_sessie';
export const PORTAL_PATH = '/portaal';

export const LOGIN_LIMITS = {
  perEmail: { limit: 5, windowMs: 60 * 60 * 1000 },
  perIp: { limit: 30, windowMs: 60 * 60 * 1000 },
};

export type Role = 'provider' | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  provider: {
    id: string;
    slug: string;
    name: string;
    status: string;
    route: string;
    hiddenReason: string | null;
  } | null;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;
export function normalizeEmail(input: unknown): string | null {
  const e = String(input ?? '').trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

async function audit(db: Db, actor: string, action: string, target: string | null, details?: unknown) {
  await db.insert(auditLog).values({ actor, action, target, details: details ?? null });
}

// --- Inloglink -------------------------------------------------------------

/**
 * Verstuurt een inloglink als het adres bij een actieve gebruiker hoort. De aanroeper toont
 * altijd hetzelfde antwoord, zodat niet te achterhalen is welke adressen bekend zijn.
 */
export async function requestLoginLink(
  db: Db,
  rawEmail: unknown,
  opts: { origin: string; ip?: string | null; now?: Date },
): Promise<{ sent: boolean; limited: boolean }> {
  const now = opts.now ?? new Date();
  const email = normalizeEmail(rawEmail);
  if (!email) return { sent: false, limited: false };

  const okEmail = await hitRateLimit(db, `login:email:${sha256(email)}`, LOGIN_LIMITS.perEmail.limit, LOGIN_LIMITS.perEmail.windowMs, now);
  const okIp = opts.ip ? await hitRateLimit(db, `login:ip:${sha256(opts.ip)}`, LOGIN_LIMITS.perIp.limit, LOGIN_LIMITS.perIp.windowMs, now) : true;
  if (!okEmail || !okIp) return { sent: false, limited: true };

  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user || user.disabledAt) return { sent: false, limited: false };

  const link = await createLoginLink(db, user.id, opts.origin, now);
  await sendMail(loginLinkMail(email, link));
  return { sent: true, limited: false };
}

/** Maakt een eenmalige inloglink (15 minuten geldig). Alleen de hash van het token wordt opgeslagen. */
export async function createLoginLink(db: Db, userId: string, origin: string, now = new Date()): Promise<string> {
  const token = randomToken();
  await db.insert(loginTokens).values({ tokenHash: sha256(token), userId, createdAt: now, expiresAt: new Date(now.getTime() + LOGIN_TOKEN_TTL_MS) });
  return `${origin}${PORTAL_PATH}/inloggen/bevestigen?token=${encodeURIComponent(token)}`;
}

/** Kijkt of een token (nog) bruikbaar is, zonder het te verbruiken (voor de bevestigingspagina). */
export async function peekLoginToken(db: Db, token: string, now = new Date()): Promise<boolean> {
  if (!token) return false;
  const [row] = await db
    .select({ userId: loginTokens.userId })
    .from(loginTokens)
    .where(and(eq(loginTokens.tokenHash, sha256(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now)));
  return !!row;
}

/**
 * Verbruikt een inloglink (eenmalig) en maakt een sessie. Geeft het sessie-id terug dat in de
 * cookie komt; in de database staat alleen de hash ervan.
 */
export async function consumeLoginToken(db: Db, token: string, now = new Date()): Promise<{ sessionId: string; userId: string } | null> {
  if (!token || token.length > 100) return null;
  const [used] = await db
    .update(loginTokens)
    .set({ usedAt: now })
    .where(and(eq(loginTokens.tokenHash, sha256(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now)))
    .returning({ userId: loginTokens.userId });
  if (!used) return null;
  const [user] = await db.select().from(users).where(eq(users.id, used.userId));
  if (!user || user.disabledAt) return null;

  const sessionId = randomToken();
  await db.insert(sessions).values({ idHash: sha256(sessionId), userId: user.id, createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) });
  await db.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
  await audit(db, user.email, 'user.login', user.providerId);
  return { sessionId, userId: user.id };
}

// --- Sessies ------------------------------------------------------------------

export async function loadSession(db: Db, sessionId: string | undefined, now = new Date()): Promise<SessionUser | null> {
  if (!sessionId || sessionId.length > 100) return null;
  const idHash = sha256(sessionId);
  const [row] = await db
    .select({
      expiresAt: sessions.expiresAt,
      id: users.id,
      email: users.email,
      role: users.role,
      disabledAt: users.disabledAt,
      pId: providers.id,
      pSlug: providers.slug,
      pName: providers.name,
      pStatus: providers.status,
      pRoute: providers.route,
      pHidden: providers.hiddenReason,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(providers, eq(providers.id, users.providerId))
    .where(eq(sessions.idHash, idHash));
  if (!row || row.disabledAt || row.expiresAt <= now) return null;

  // Glijdende verloopdatum: 8 uur na het laatste gebruik.
  const newExpiry = now.getTime() + SESSION_TTL_MS;
  if (newExpiry - row.expiresAt.getTime() > SESSION_REFRESH_MS) {
    await db.update(sessions).set({ expiresAt: new Date(newExpiry) }).where(eq(sessions.idHash, idHash));
  }
  return {
    id: row.id,
    email: row.email,
    role: row.role === 'admin' ? 'admin' : 'provider',
    provider: row.pId
      ? { id: row.pId, slug: row.pSlug!, name: row.pName!, status: row.pStatus!, route: row.pRoute!, hiddenReason: row.pHidden }
      : null,
  };
}

export async function destroySession(db: Db, sessionId: string | undefined): Promise<void> {
  if (sessionId) await db.delete(sessions).where(eq(sessions.idHash, sha256(sessionId)));
}

/** Ruimt verlopen sessies en tokens op (dagelijkse taak). */
export async function purgeExpiredAuth(db: Db, now = new Date()): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  await db.delete(loginTokens).where(or(lt(loginTokens.expiresAt, dayAgo), and(sql`${loginTokens.usedAt} is not null`, lt(loginTokens.usedAt, dayAgo))));
}

// --- Gebruikers ---------------------------------------------------------------

export class UserError extends Error {}

/**
 * Nodigt een gebruiker uit. De uitnodiging bevat geen token: de ontvanger vraagt zelf een
 * inloglink aan, zodat er geen lang geldige links in mailboxen staan.
 */
export async function inviteUser(
  db: Db,
  input: { email: unknown; role: Role; providerId: string | null; invitedBy: string; origin: string },
): Promise<{ userId: string; reactivated: boolean }> {
  const email = normalizeEmail(input.email);
  if (!email) throw new UserError('Vul een geldig e-mailadres in.');
  if (input.role === 'provider' && !input.providerId) throw new UserError('Een aanbiedersaccount hoort bij een aanbieder.');
  if (input.role === 'admin' && input.providerId) throw new UserError('Een beheerder hoort niet bij een aanbieder.');

  let providerName: string | null = null;
  if (input.providerId) {
    const [p] = await db.select({ name: providers.name, status: providers.status }).from(providers).where(eq(providers.id, input.providerId));
    if (!p) throw new UserError('Onbekende aanbieder.');
    if (p.status !== 'active') throw new UserError('Deze deelnemer is beëindigd.');
    providerName = p.name;
  }

  const [existing] = await db.select().from(users).where(eq(users.email, email));
  let userId: string;
  let reactivated = false;
  if (existing) {
    // Eén gebruiker hoort bij precies één aanbieder (aanname 4).
    if (existing.role !== input.role || existing.providerId !== input.providerId) {
      // Neutrale melding: een aanbieder mag niet kunnen nagaan of een adres bij een ander bekend is.
      throw new UserError('Dit e-mailadres kan niet worden uitgenodigd. Gebruik een ander adres, of mail info@coe-dsc.nl als je denkt dat dit niet klopt.');
    }
    if (!existing.disabledAt) throw new UserError('Deze persoon heeft al toegang.');
    await db.update(users).set({ disabledAt: null, invitedBy: input.invitedBy }).where(eq(users.id, existing.id));
    userId = existing.id;
    reactivated = true;
  } else {
    const [row] = await db
      .insert(users)
      .values({ email, role: input.role, providerId: input.providerId, invitedBy: input.invitedBy })
      .returning({ id: users.id });
    userId = row!.id;
  }
  await audit(db, input.invitedBy, 'user.invite', input.providerId, { email, role: input.role, reactivated });
  await sendMail(invitationMail(email, { providerName, invitedBy: input.invitedBy, loginUrl: `${input.origin}${PORTAL_PATH}/inloggen` }));
  return { userId, reactivated };
}

/** Trekt de toegang van een collega in. Alleen binnen de eigen aanbieder, en niet van jezelf. */
export async function disableColleague(db: Db, actor: SessionUser, targetUserId: string): Promise<void> {
  if (!actor.provider) throw new UserError('Geen aanbieder.');
  if (targetUserId === actor.id) throw new UserError('Je kunt je eigen toegang niet intrekken.');
  const [target] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.id, targetUserId), eq(users.providerId, actor.provider.id), isNull(users.disabledAt)));
  if (!target) throw new UserError('Deze collega bestaat niet (meer).');
  await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, target.id));
  await db.delete(sessions).where(eq(sessions.userId, target.id));
  await audit(db, actor.email, 'user.disable', actor.provider.id, { email: target.email });
}

export async function listColleagues(db: Db, providerId: string) {
  return db
    .select({ id: users.id, email: users.email, createdAt: users.createdAt, lastLoginAt: users.lastLoginAt, invitedBy: users.invitedBy })
    .from(users)
    .where(and(eq(users.providerId, providerId), isNull(users.disabledAt)))
    .orderBy(users.email);
}
