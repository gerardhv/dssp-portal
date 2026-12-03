import { lt } from 'drizzle-orm';
import type { Db } from './db/client';
import { fetchLog } from './db/schema';
import { purgeExpiredAuth } from './auth';
import { purgeRateLimits } from './rate-limit';
import { runReminders } from './services/reminders';
import { runSourceChecks, type FetchHooks } from './services/sources';

/** Ophaalhistorie wordt 180 dagen bewaard. */
export const FETCH_LOG_RETENTION_DAYS = 180;

export async function runDailyTasks(db: Db, opts: { origin: string; now?: Date; hooks?: FetchHooks }) {
  const now = opts.now ?? new Date();
  const sources = await runSourceChecks(db, { origin: opts.origin, now, hooks: opts.hooks });
  const reminders = await runReminders(db, { origin: opts.origin, now });
  await purgeExpiredAuth(db, now);
  await purgeRateLimits(db, now);
  await db.delete(fetchLog).where(lt(fetchLog.at, new Date(now.getTime() - FETCH_LOG_RETENTION_DAYS * 86_400_000)));
  return { sources, reminders };
}
