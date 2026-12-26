/**
 * A saved order applied to the current items: the saved ones that still exist first, in their saved
 * order, then any new item (added to the screen since) at the end. Unknown or repeated ids are dropped.
 */
export function applyOrder(ids: string[], saved: string[] | null): string[] {
  if (!saved) return ids
  const known = saved.filter((id, i) => ids.includes(id) && saved.indexOf(id) === i)
  return [...known, ...ids.filter((id) => !known.includes(id))]
}
