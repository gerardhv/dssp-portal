import type { APIRoute } from 'astro';
import { offeringSchema } from '../../../domain/offering/validate';
import { openJson, openOptions } from '../../../lib/open-data';

export const GET: APIRoute = ({ request }) => openJson(request, offeringSchema, { maxAge: 3600 });
export const OPTIONS: APIRoute = () => openOptions();
