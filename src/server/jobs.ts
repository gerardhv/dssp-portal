import type { Db } from './db/client';
import { purgeExpiredAuth } from './auth';
import { purgeRateLimits } from './rate-limit';
import { runReminders } from './services/reminders';

export async function runDailyTasks(db: Db, opts: { origin: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const reminders = await runReminders(db, { origin: opts.origin, now });
  await purgeExpiredAuth(db, now);
  await purgeRateLimits(db, now);
  return { reminders };
}
