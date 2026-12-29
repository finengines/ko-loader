import { EMPTY_LOAD, type Load } from "@/lib/load"

export type NamedLoad = {
  id: string
  name: string
  load: Load
}

export const FIRST_LOAD: NamedLoad = {
  id: "main",
  name: "this load",
  load: EMPTY_LOAD,
}

/** Folders worth jumping to in this library, relative to Samples. */
export const DEFAULT_PIN_TAILS = [
  "Sound Packs New/1 808s - Bass",
  "Sound Packs New/4 Breaks + Drums",
  "Sound Packs New/3 Loops",
  "Sound Packs New/7 Vocals",
  "Drum Kits",
  "Bass Music",
  "Fins Samples",
  "SKETCHBOOK-SOUNDS",
]

export function defaultPins(root: string) {
  return DEFAULT_PIN_TAILS.map((tail) => `${root}/${tail}`)
}

export function stash(shelf: NamedLoad[], id: string, load: Load): NamedLoad[] {
  return shelf.map((item) => (item.id === id ? { ...item, load } : item))
}

export function nextLoadName(shelf: NamedLoad[]) {
  let n = shelf.length + 1
  while (shelf.some((item) => item.name === `load ${n}`)) n++
  return `load ${n}`
}

export function newId() {
  return `load-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}
