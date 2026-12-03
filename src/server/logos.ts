import sharp from 'sharp';

export const LOGO_MAX = { width: 320, height: 160 } as const;
export const LOGO_MIME = 'image/webp';

/**
 * Zet een aangeleverd logo om naar één vast formaat: WebP binnen 320×160, transparante achtergrond.
 * SVG wordt gerasterd, zodat er nooit actieve SVG-inhoud van een aanbieder op de site komt.
 * Iedere aanbieder krijgt zo dezelfde ruimte (neutraliteitseis 2).
 */
export async function normalizeLogo(input: Uint8Array): Promise<Uint8Array> {
  const out = await sharp(input, { density: 300, limitInputPixels: 40_000_000 })
    .resize({ width: LOGO_MAX.width, height: LOGO_MAX.height, fit: 'inside' })
    .webp({ quality: 90 })
    .toBuffer();
  return new Uint8Array(out);
}
