import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/** Contentpagina's als Markdown in de repository (content/pages/nl). */
const pages = defineCollection({
  loader: glob({ pattern: '*.md', base: './content/pages/nl' }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    /** Toon de verplichte toelichting over het aanbod onderaan. */
    offering: z.boolean().default(false),
  }),
});

export const collections = { pages };
