import { classificationToneStyle } from '@/modules/classification'

/** Reuse the existing palette allocator, with a namespace for member identities.
 * Categories keep the same slot as classification pages. Raw colors stay intact;
 * CSS selects classic raw vs themed series without changing the stored record. */
export function familyToneStyle(kind: 'member' | 'category', id: string, rawColor?: string) {
  const tone = classificationToneStyle('category', kind === 'member' ? `family-member:${id}` : id, rawColor)
  return {
    '--family-raw': tone['--classification-raw'],
    '--family-series': tone['--classification-series'],
  }
}
