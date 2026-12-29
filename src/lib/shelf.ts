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
