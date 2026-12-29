export const BANKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/** TE's own order for the first six, then sensible homes for the rest. */
export const DEFAULT_BANK_NAMES = [
  "kicks",
  "snares",
  "hats",
  "percussion",
  "bass",
  "melodic",
  "vocals",
  "foley",
  "fx",
  "extras",
]

/** The kinds of sound the library recognises from file and folder names. */
export const KINDS = [
  "kicks",
  "snares",
  "hats",
  "percussion",
  "bass",
  "melodic",
  "loops",
  "vocals",
  "foley",
  "fx",
]

export const bankOf = (slot: number) => Math.floor(slot / 100)

/** Slot 0 doesn't exist, so the first bank holds 99. */
export const slotsIn = (bank: number) =>
  Array.from({ length: 100 }, (_, i) => bank * 100 + i).filter((s) => s > 0)

export const slotLabel = (slot: number) => String(slot).padStart(3, "0")

export const bankRange = (bank: number) =>
  `${slotLabel(Math.max(1, bank * 100))}–${slotLabel(bank * 100 + 99)}`

/** Follows the names you give your banks, not fixed numbers. */
export function bankFor(kind: string | null, names: string[]): number | null {
  if (!kind) return null
  const bank = names.findIndex((name) => name.toLowerCase().includes(kind))
  return bank === -1 ? null : bank
}
