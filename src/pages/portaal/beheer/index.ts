import type { APIRoute } from 'astro';
import { portalRoutes } from '../../../server/portal';

/** Het beheeroverzicht is het gewone overzicht van de portal. */
export const GET: APIRoute = ({ redirect }) => redirect(portalRoutes.home, 303);
