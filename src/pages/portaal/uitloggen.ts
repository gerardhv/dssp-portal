import type { APIRoute } from 'astro';
import { getDb } from '../../server/db/client';
import { destroySession, PORTAL_PATH, SESSION_COOKIE } from '../../server/auth';
import { portalRoutes } from '../../server/portal';

export const POST: APIRoute = async ({ cookies, redirect }) => {
  await destroySession(await getDb(), cookies.get(SESSION_COOKIE)?.value);
  cookies.delete(SESSION_COOKIE, { path: PORTAL_PATH });
  return redirect(`${portalRoutes.login}?melding=uitgelogd`, 303);
};

export const GET: APIRoute = ({ redirect }) => redirect(portalRoutes.home, 303);
