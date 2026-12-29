import type { DeviceSound, Sample, Settings } from "@/lib/api"
import { bankOf, slotsIn } from "@/lib/banks"

/** One sound waiting to go to the device. */
export type Staged = {
  path: string
  isLoop: boolean
  /** Only what you changed. Everything else follows the suggestion. */
  tweaks: Partial<Settings>
  name?: string
  /** Checksum of the device sound this replaces, or null for an empty slot. */
  replaces: number | null
}

/** Everything that will change on the next send. Nothing here has happened yet. */
export type Load = {
  staged: Record<number, Staged>
  /** Slot to the checksum of the sound marked for removal. */
  removed: Record<number, number>
}

export type Sounds = ReadonlyMap<number, DeviceSound>
export type NewSample = Pick<Sample, "path" | "isLoop"> & {
  tweaks?: Partial<Settings>
}

export const EMPTY_LOAD: Load = { staged: {}, removed: {} }

const slotsOf = (record: Record<number, unknown>) =>
  Object.keys(record).map(Number)

/** Empty slots first, then ones you've marked for removal. */
export function nextFree(load: Load, sounds: Sounds, bank: number) {
  const open = slotsIn(bank).filter((slot) => !load.staged[slot])
  return (
    open.find((slot) => !sounds.has(slot)) ??
    open.find((slot) => slot in load.removed) ??
    null
  )
}

export function freeIn(load: Load, sounds: Sounds, bank: number) {
  return slotsIn(bank).filter(
    (slot) => !load.staged[slot] && (!sounds.has(slot) || slot in load.removed)
  ).length
}

const stage = (load: Load, sounds: Sounds, slot: number, item: NewSample) => ({
  ...load,
  staged: {
    ...load.staged,
    [slot]: { tweaks: {}, ...item, replaces: sounds.get(slot)?.crc ?? null },
  },
})

/** First bank from `from` that still has a free slot, wrapping around. */
export function nextOpenBank(
  load: Load,
  sounds: Sounds,
  from: number,
  banks: number[]
) {
  const order = [...banks.slice(from), ...banks.slice(0, from)]
  return order.find((bank) => freeIn(load, sounds, bank) > 0) ?? null
}

/** Adds to the next free slots. Never replaces a sound you're keeping. */
export function addToBank(
  load: Load,
  sounds: Sounds,
  samples: NewSample[],
  bank: number
) {
  const present = new Map(
    slotsOf(load.staged)
      .filter((slot) => bankOf(slot) === bank)
      .map((slot) => [load.staged[slot].path, slot])
  )
  const slots: number[] = []
  let already = 0
  let left = 0
  for (const { path, isLoop, tweaks } of samples) {
    if (present.has(path)) {
      already++
      continue
    }
    const slot = nextFree(load, sounds, bank)
    if (slot === null) {
      left++
      continue
    }
    load = stage(load, sounds, slot, { path, isLoop, tweaks: tweaks ?? {} })
    present.set(path, slot)
    slots.push(slot)
  }
  return { load, slots, already, left }
}

/** Puts one sample in an exact slot, replacing whatever was there. */
export function placeAt(
  load: Load,
  sounds: Sounds,
  sample: NewSample,
  slot: number
): Load {
  const { path, isLoop, tweaks } = sample
  return stage(load, sounds, slot, { path, isLoop, tweaks: tweaks ?? {} })
}

/** Only staged sounds can move. Ones already on the device stay put. */
export function moveToBank(
  load: Load,
  sounds: Sounds,
  from: number[],
  bank: number
) {
  const slots: number[] = []
  for (const slot of from) {
    const item = load.staged[slot]
    if (!item || bankOf(slot) === bank) continue
    const target = nextFree(load, sounds, bank)
    if (target === null) break
    load = stage(unstage(load, slot), sounds, target, item)
    slots.push(target)
  }
  return { load, slots }
}

export function moveToSlot(
  load: Load,
  sounds: Sounds,
  from: number,
  to: number
): Load {
  const item = load.staged[from]
  if (!item || from === to) return load
  const other = load.staged[to]
  let next = stage(unstage(load, from), sounds, to, item)
  if (other) next = stage(next, sounds, from, other)
  return next
}

function unstage(load: Load, slot: number): Load {
  const staged = { ...load.staged }
  delete staged[slot]
  return { ...load, staged }
}

/** Takes staged sounds back out, and marks device sounds for removal. */
export function remove(load: Load, sounds: Sounds, slots: number[]): Load {
  for (const slot of slots) {
    const sound = sounds.get(slot)
    if (load.staged[slot]) load = unstage(load, slot)
    else if (sound)
      load = { ...load, removed: { ...load.removed, [slot]: sound.crc } }
  }
  return load
}

export function keep(load: Load, slots: number[]): Load {
  const removed = { ...load.removed }
  slots.forEach((slot) => delete removed[slot])
  return { ...load, removed }
}

export function tweak(
  load: Load,
  slots: number[],
  change: Partial<Settings> | null
): Load {
  const staged = { ...load.staged }
  for (const slot of slots) {
    const item = staged[slot]
    if (item)
      staged[slot] = {
        ...item,
        tweaks: change ? { ...item.tweaks, ...change } : {},
      }
  }
  return { ...load, staged }
}

/**
 * Rechecks the load against what's really on the device. If a slot changed since
 * you staged it, the new sound moves aside rather than replace something unseen.
 */
export function reconcile(load: Load, sounds: Sounds) {
  const removed = Object.fromEntries(
    Object.entries(load.removed).filter(
      ([slot, crc]) => sounds.get(Number(slot))?.crc === crc
    )
  )
  let next: Load = { staged: {}, removed }
  const displaced: [number, Staged][] = []
  for (const slot of slotsOf(load.staged)) {
    const item = load.staged[slot]
    const occupant = sounds.get(slot)?.crc ?? null
    if (occupant === null || occupant === item.replaces)
      next = stage(next, sounds, slot, item)
    else displaced.push([slot, item])
  }
  const moved: number[] = []
  const dropped: Staged[] = []
  for (const [slot, item] of displaced) {
    const target = nextFree(next, sounds, bankOf(slot))
    if (target === null) dropped.push(item)
    else {
      next = stage(next, sounds, target, item)
      moved.push(target)
    }
  }
  return { load: next, moved, dropped }
}

/** Clears what made it across. Anything that didn't stays ready to try again. */
export function settle(load: Load, added: number[], gone: number[]): Load {
  const staged = { ...load.staged }
  const removed = { ...load.removed }
  added.forEach((slot) => {
    delete staged[slot]
    delete removed[slot]
  })
  gone.forEach((slot) => delete removed[slot])
  return { staged, removed }
}

const BLOCK = 4096

/** Space a sound really takes: the KO II stores whole blocks. Matches client.rs. */
export const spaceFor = (bytes: number) => Math.ceil(bytes / BLOCK) * BLOCK

export function summarise(load: Load, sounds: Sounds) {
  const adding = slotsOf(load.staged)
  const replacing = adding.filter((slot) => sounds.has(slot))
  const removing = slotsOf(load.removed).filter(
    (slot) => !load.staged[slot] && sounds.has(slot)
  )
  const outgoing = [...replacing, ...removing].sort((a, b) => a - b)
  return {
    adding,
    replacing,
    removing,
    freedBytes: outgoing.reduce(
      (sum, s) => sum + spaceFor(sounds.get(s)!.bytes),
      0
    ),
    usedByProjects: outgoing
      .map((slot) => sounds.get(slot)!)
      .filter((sound) => sound.projects.length > 0),
  }
}
