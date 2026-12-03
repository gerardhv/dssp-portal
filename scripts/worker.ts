/**
 * Dagelijkse taken (draait als aparte dienst `worker` in Docker Compose):
 * - halfjaarlijkse herinnering en de markering "niet recent bevestigd" (route B);
 * - opruimen van verlopen sessies, inloglinks en rate-limit-tellers.
 * Route A (dagelijks ophalen) komt hier in M3 bij.
 *
 *   tsx scripts/worker.ts         → elke 24 uur, eerste keer direct
 *   tsx scripts/worker.ts --once  → één keer en stoppen
 */
import { openDatabase } from '../src/server/db/client';
import { runDailyTasks } from '../src/server/jobs';

const once = process.argv.includes('--once');
const origin = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
const database = await openDatabase();

async function tick() {
  try {
    const r = await runDailyTasks(database.db, { origin });
    console.log(`[worker] ${new Date().toISOString()} herinneringen: ${r.reminders.reminded.length}, gemarkeerd: ${r.reminders.marked.length}`);
  } catch (e) {
    console.error('[worker] fout:', e);
  }
}

await tick();
if (once) await database.close();
else setInterval(tick, 24 * 60 * 60 * 1000);
