/**
 * A route done in the opposite direction. Consecutive sites of the same fixed-order group (e.g.
 * sites in one complex that can only be done one way round) stay together and keep their order;
 * everything else is reversed.
 */
export function reverseRoute<T>(items: readonly T[], groupOf: (item: T) => string | null | undefined): T[] {
  const blocks: T[][] = []
  for (const item of items) {
    const group = groupOf(item)
    const last = blocks.at(-1)
    if (group && last && groupOf(last[0]) === group) last.push(item)
    else blocks.push([item])
  }
  return blocks.reverse().flat()
}
