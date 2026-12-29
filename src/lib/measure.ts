import { api, type Prepared, type Settings } from "@/lib/api"

export const FULL_RATE = 46_875
const AT_ONCE = 4

export type Tuned = {
  path: string
  isLoop: boolean
  tweaks: Partial<Settings>
}
export type Measured = Record<string, Prepared>

const keyOf = (path: string, s: Settings) =>
  `${path}|${s.stereo}|${s.rate}|${s.trim}|${s.level}`

/** Suggested settings with your changes on top. */
export const settingsOf = (item: Tuned, auto: Prepared): Settings => ({
  ...auto.suggested,
  ...item.tweaks,
})

/** What a sound will be once prepared, if it's been worked out yet. */
export function infoOf(measured: Measured, item: Tuned): Prepared | undefined {
  const auto = measured[item.path]
  return auto && measured[keyOf(item.path, settingsOf(item, auto))]
}

let running = 0
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>, urgent: boolean): Promise<T> {
  if (running >= AT_ONCE)
    await new Promise<void>((go) =>
      urgent ? waiting.unshift(go) : waiting.push(go)
    )
  else running++
  try {
    return await work()
  } finally {
    // Hand the place straight to the next in line.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

/** Works out settings and size. `known` is read late so results get reused. */
export async function measure(
  item: Tuned,
  known: () => Measured,
  save: (results: Measured) => void,
  urgent = false
): Promise<Prepared> {
  let auto = known()[item.path]
  if (!auto) {
    auto = await inTurn(
      async () =>
        known()[item.path] ?? api.prepare(item.path, item.isLoop, null),
      urgent
    )
    save({ [item.path]: auto, [keyOf(item.path, auto.suggested)]: auto })
  }
  const settings = settingsOf(item, auto)
  const key = keyOf(item.path, settings)
  const ready =
    known()[key] ??
    (await inTurn(() => api.prepare(item.path, item.isLoop, settings), urgent))
  if (!known()[key]) save({ [key]: ready })
  return ready
}
