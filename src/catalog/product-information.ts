import { z } from 'zod';

export const imageSource = z.string().max(1_000).refine(value => /^\/(?:catalog|media|api\/media)\/[\w./-]+$/.test(value) && !value.includes('..'));
const httpsUrl = z.url({ protocol: /^https$/ }).max(2_048).refine(value => {
  const url = URL.parse(value);
  return url !== null && !url.username && !url.password;
}, 'Enter an HTTPS link without credentials.');
const title = z.string().trim().max(160).default('');
const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), title, text: z.string().trim().min(1).max(8_000) }),
  z.object({ type: z.literal('image'), title, src: imageSource, alt: z.string().trim().max(200).default('') }),
  z.object({ type: z.literal('video'), title, src: httpsUrl.refine(value => /\.(mp4|webm)$/i.test(URL.parse(value)?.pathname ?? ''), 'Enter a direct MP4 or WebM link.') }),
  z.object({ type: z.literal('link'), title: z.string().trim().min(1).max(160), src: httpsUrl }),
]);
export const productInformationInput = z.array(block).max(20);
type Block = z.output<typeof block>;

export function productInformation(row: Record<string, unknown>): Block[] {
  if (typeof row.information === 'string') return JSON.parse(row.information) as Block[];
  const fields = [
    ['description', ''], ['highlights', 'Highlights'], ['fabric', 'Fabric'],
    ['fit_notes', 'Fit and sizing'], ['care', 'Care instructions'], ['size_guide', 'Size guide'],
  ] as const;
  return fields.flatMap(([field, title]) => {
    const text = typeof row[field] === 'string' ? row[field].trim() : '';
    return text ? [{ type: 'text', title, text }] : [];
  });
}
