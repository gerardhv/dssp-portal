import type { APIRoute } from 'astro';
import example from '../../../seed/offering-example.json';
import { openJson, openOptions } from '../../lib/open-data';

export const GET: APIRoute = ({ request }) => openJson(request, example, { maxAge: 3600 });
export const OPTIONS: APIRoute = () => openOptions();
