/**
 * Each scent has its own colour, so the technician picks the right bottle at a glance.
 * The built-in scents have fixed colours; a scent added later gets one from the palette
 * (always the same one for the same name).
 */

const FIXED: Record<string, string> = {
  לבנדר: 'bg-gray-950 text-white ring-gray-950',
  הדרים: 'bg-red-600 text-white ring-red-700',
  'תה ירוק': 'bg-emerald-600 text-white ring-emerald-700',
  וניל: 'bg-blue-600 text-white ring-blue-700',
  ים: 'bg-gray-100 text-gray-700 ring-gray-300',
}

const PALETTE = [
  'bg-purple-600 text-white ring-purple-700',
  'bg-orange-500 text-white ring-orange-600',
  'bg-teal-600 text-white ring-teal-700',
  'bg-pink-600 text-white ring-pink-700',
  'bg-yellow-300 text-yellow-950 ring-yellow-500',
  'bg-indigo-700 text-white ring-indigo-800',
]

export function scentColor(name: string): string {
  const key = name.trim()
  const fixed = FIXED[key]
  if (fixed) return fixed
  let hash = 0
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[hash % PALETTE.length]
}
