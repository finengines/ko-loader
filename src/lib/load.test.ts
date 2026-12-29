import { describe, expect, it } from "vitest"

import type { DeviceSound } from "@/lib/api"
import { bankFor, DEFAULT_BANK_NAMES, slotsIn } from "@/lib/banks"
import {
  addToBank,
  EMPTY_LOAD,
  freeIn,
  keep,
  moveToBank,
  moveToSlot,
  placeAt,
  reconcile,
  remove,
  settle,
  summarise,
} from "@/lib/load"

const device = (...slots: number[]) =>
  new Map<number, DeviceSound>(
    slots.map((slot) => [
      slot,
      {
        slot,
        bytes: 1000,
        name: `s${slot}`,
        channels: 1,
        rate: 46875,
        crc: slot * 7,
        projects: slot % 2 ? [3] : [],
      },
    ])
  )
const sample = (path: string) => ({ path, isLoop: false })

describe("adding", () => {
  it("fills the gaps in a bank and never touches kept sounds", () => {
    const sounds = device(100, 102)
    const result = addToBank(EMPTY_LOAD, sounds, ["a", "b", "c"].map(sample), 1)
    expect(result.slots).toEqual([101, 103, 104])
    expect(summarise(result.load, sounds).replacing).toEqual([])
  })

  it("starts the first bank at slot 1", () => {
    expect(addToBank(EMPTY_LOAD, device(), [sample("a")], 0).slots).toEqual([1])
    expect(slotsIn(0)).toHaveLength(99)
  })

  it("skips duplicates and says what didn't fit", () => {
    const sounds = device(...slotsIn(2).slice(0, 99))
    const first = addToBank(
      EMPTY_LOAD,
      sounds,
      [sample("a"), sample("a"), sample("b")],
      2
    )
    expect(first).toMatchObject({ slots: [299], already: 1, left: 1 })
  })

  it("uses slots marked for removal only when nothing is empty", () => {
    const sounds = device(...slotsIn(2))
    const load = remove(EMPTY_LOAD, sounds, [250])
    expect(freeIn(load, sounds, 2)).toBe(1)
    const result = addToBank(load, sounds, [sample("a")], 2)
    expect(result.slots).toEqual([250])
    expect(summarise(result.load, sounds)).toMatchObject({
      replacing: [250],
      removing: [],
      freedBytes: 1000,
    })
  })
})

describe("moving", () => {
  it("moves staged sounds between banks but not device sounds", () => {
    const sounds = device(100)
    const { load } = addToBank(EMPTY_LOAD, sounds, [sample("a")], 1)
    const moved = moveToBank(load, sounds, [100, 101], 3)
    expect(moved.slots).toEqual([300])
    expect(moved.load.staged[101]).toBeUndefined()
  })

  it("swaps two staged sounds", () => {
    const { load } = addToBank(EMPTY_LOAD, device(), ["a", "b"].map(sample), 1)
    const next = moveToSlot(load, device(), 100, 101)
    expect(next.staged[100].path).toBe("b")
    expect(next.staged[101].path).toBe("a")
  })
})

describe("removing", () => {
  it("takes a replacement back out without marking the original", () => {
    const sounds = device(101)
    const load = placeAt(EMPTY_LOAD, sounds, sample("a"), 101)
    expect(summarise(load, sounds).usedByProjects).toHaveLength(1)
    expect(remove(load, sounds, [101])).toEqual(EMPTY_LOAD)
  })

  it("can be taken back", () => {
    const sounds = device(101)
    const load = remove(EMPTY_LOAD, sounds, [101, 555])
    expect(load.removed).toEqual({ 101: 707 })
    expect(keep(load, [101])).toEqual(EMPTY_LOAD)
  })
})

describe("when the device turns out different", () => {
  it("moves a staged sound aside rather than replace something unseen", () => {
    const { load } = addToBank(EMPTY_LOAD, device(), [sample("a")], 1)
    const result = reconcile(load, device(100))
    expect(result.moved).toEqual([101])
    expect(summarise(result.load, device(100)).replacing).toEqual([])
  })

  it("keeps a replacement you chose", () => {
    const load = placeAt(EMPTY_LOAD, device(100), sample("a"), 100)
    expect(reconcile(load, device(100)).load).toEqual(load)
  })

  it("forgets a removal if a different sound is there now", () => {
    const load = remove(EMPTY_LOAD, device(100), [100])
    const changed = device(100)
    changed.get(100)!.crc = 1
    expect(reconcile(load, changed).load.removed).toEqual({})
  })

  it("reports sounds with nowhere to go", () => {
    const { load } = addToBank(EMPTY_LOAD, device(), [sample("a")], 1)
    expect(reconcile(load, device(...slotsIn(1))).dropped).toHaveLength(1)
  })
})

it("keeps what didn't make it across", () => {
  const { load } = addToBank(EMPTY_LOAD, device(), ["a", "b"].map(sample), 1)
  expect(Object.keys(settle(load, [100], []).staged)).toEqual(["101"])
})

it("matches kinds to however you've named your banks", () => {
  expect(bankFor("kicks", DEFAULT_BANK_NAMES)).toBe(0)
  expect(bankFor("loops", DEFAULT_BANK_NAMES)).toBeNull()
  expect(bankFor("loops", ["drums", "My Loops"])).toBe(1)
})
