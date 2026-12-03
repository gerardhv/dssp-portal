import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, providers } from '../db/schema';

/**
 * Beëindigt de deelname. De aanbieder verdwijnt direct uit alle openbare uitvoer, omdat die
 * uitsluitend via loadPublicCatalogue() loopt. Gegevens blijven bewaard voor het logboek.
 * (Het beheerscherm hiervoor komt in M4.)
 */
export async function terminateParticipant(db: Db, providerId: string, actor: string, reason?: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(providers).set({ status: 'terminated', terminatedAt: new Date() }).where(eq(providers.id, providerId));
    await tx.insert(auditLog).values({ actor, action: 'participant.terminate', target: providerId, details: reason ? { reason } : null });
  });
}

/** Verbergt een profiel tijdelijk, met een vastgelegde reden. De inhoud blijft ongewijzigd. */
export async function hideParticipant(db: Db, providerId: string, actor: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Een reden is verplicht.');
  await db.transaction(async (tx) => {
    await tx.update(providers).set({ hiddenReason: reason.trim(), hiddenAt: new Date() }).where(eq(providers.id, providerId));
    await tx.insert(auditLog).values({ actor, action: 'participant.hide', target: providerId, details: { reason: reason.trim() } });
  });
}

export async function unhideParticipant(db: Db, providerId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(providers).set({ hiddenReason: null, hiddenAt: null }).where(eq(providers.id, providerId));
    await tx.insert(auditLog).values({ actor, action: 'participant.unhide', target: providerId });
  });
}
