/** Finder-style selection over any ordered list. */
export type Selection<K> = {
  cursor: K | null
  anchor: K | null
  picked: ReadonlySet<K>
}

export type PickMode = "one" | "range" | "toggle"

export const nothing = <K>(): Selection<K> => ({
  cursor: null,
  anchor: null,
  picked: new Set(),
})

export const only = <K>(key: K): Selection<K> => ({
  cursor: key,
  anchor: key,
  picked: new Set([key]),
})

export function pick<K>(
  selection: Selection<K>,
  order: K[],
  key: K,
  mode: PickMode
): Selection<K> {
  if (mode === "toggle") {
    const picked = new Set(selection.picked)
    if (!picked.delete(key)) picked.add(key)
    return { cursor: key, anchor: key, picked }
  }
  const from = selection.anchor === null ? -1 : order.indexOf(selection.anchor)
  if (mode === "one" || from === -1) return only(key)
  const to = order.indexOf(key)
  return {
    cursor: key,
    anchor: selection.anchor,
    picked: new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1)),
  }
}

export function step<K>(
  selection: Selection<K>,
  order: K[],
  by: number
): K | null {
  if (order.length === 0) return null
  const at = selection.cursor === null ? -1 : order.indexOf(selection.cursor)
  if (at === -1) return by > 0 ? order[0] : order[order.length - 1]
  return order[Math.min(order.length - 1, Math.max(0, at + by))]
}
