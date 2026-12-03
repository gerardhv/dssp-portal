import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, providers, users } from '../db/schema';
import { sendMail } from '../mail';

const DAY = 24 * 60 * 60 * 1000;
/** Elk half jaar vragen we route-B-aanbieders hun gegevens te bevestigen (aanname 3). */
export const REMINDER_INTERVAL_DAYS = 182;
/** Daarna 30 dagen om te bevestigen; anders volgt de markering "niet recent bevestigd". */
export const REMINDER_GRACE_DAYS = 30;

interface ReminderState {
  lastConfirmedAt: Date | null;
  reminderSentAt: Date | null;
}

/** Is er een herinnering verstuurd die nog niet is beantwoord? */
export function reminderPending(p: ReminderState): boolean {
  return !!p.reminderSentAt && (!p.lastConfirmedAt || p.reminderSentAt > p.lastConfirmedAt);
}

export function reminderDue(p: ReminderState, now: Date): boolean {
  if (!p.lastConfirmedAt || reminderPending(p)) return false;
  return now.getTime() - p.lastConfirmedAt.getTime() >= REMINDER_INTERVAL_DAYS * DAY;
}

export function graceExpired(p: ReminderState, now: Date): boolean {
  return reminderPending(p) && now.getTime() - p.reminderSentAt!.getTime() >= REMINDER_GRACE_DAYS * DAY;
}

function reminderMail(to: string, providerName: string, origin: string) {
  return {
    to,
    subject: `Kloppen de gegevens van ${providerName} nog?`,
    text: `Hallo,

Elk half jaar vragen we deelnemers aan Data Sharing Solution Providers te bevestigen dat hun aanbod in de catalogus nog klopt.

Log in, controleer je aanbod en klik op "Mijn gepubliceerde gegevens kloppen nog", of publiceer je wijzigingen:

${origin}/portaal

Zonder bevestiging binnen ${REMINDER_GRACE_DAYS} dagen krijgt je profiel in de catalogus de markering "Niet recent bevestigd".`,
  };
}

/**
 * Dagelijkse controle voor route B:
 * 1. een half jaar na de laatste bevestiging: herinnering aan alle gebruikers van de aanbieder;
 * 2. 30 dagen na een onbeantwoorde herinnering: markering "niet recent bevestigd".
 * Bevestigen of publiceren zet lastConfirmedAt en wist de markering (zie publishOffering).
 */
export async function runReminders(db: Db, opts: { origin: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const list = await db
    .select()
    .from(providers)
    .where(and(eq(providers.status, 'active'), eq(providers.route, 'portal')));
  const reminded: string[] = [];
  const marked: string[] = [];

  for (const p of list) {
    if (reminderDue(p, now)) {
      const recipients = await db
        .select({ email: users.email })
        .from(users)
        .where(and(eq(users.providerId, p.id), isNull(users.disabledAt)));
      for (const r of recipients) await sendMail(reminderMail(r.email, p.name, opts.origin));
      await db.update(providers).set({ reminderSentAt: now }).where(eq(providers.id, p.id));
      await db.insert(auditLog).values({ actor: 'systeem', action: 'reminder.sent', target: p.id, details: { recipients: recipients.length } });
      reminded.push(p.slug);
    } else if (!p.unconfirmedSince && graceExpired(p, now)) {
      await db.update(providers).set({ unconfirmedSince: now }).where(eq(providers.id, p.id));
      await db.insert(auditLog).values({ actor: 'systeem', action: 'provider.unconfirmed', target: p.id });
      marked.push(p.slug);
    }
  }
  return { reminded, marked };
}
