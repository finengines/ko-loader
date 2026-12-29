import { describe, expect, it } from "vitest"

import { tidyName, slotsNamed } from "@/lib/format"
import { EMPTY_LOAD } from "@/lib/load"
import { nextOpenBank } from "@/lib/load"
import { BANKS } from "@/lib/banks"
import { defaultPins, nextLoadName, stash } from "@/lib/shelf"

describe("named loads", () => {
  it("writes the open load back into the shelf", () => {
    const shelf = [
      { id: "a", name: "one", load: EMPTY_LOAD },
      { id: "b", name: "two", load: EMPTY_LOAD },
    ]
    const load = {
      staged: { 1: { path: "a", isLoop: false, tweaks: {}, replaces: null } },
      removed: {},
    }
    expect(stash(shelf, "b", load)[1].load).toBe(load)
    expect(stash(shelf, "b", load)[0].load).toBe(EMPTY_LOAD)
  })

  it("picks the next unused load name", () => {
    expect(
      nextLoadName([{ id: "a", name: "this load", load: EMPTY_LOAD }])
    ).toBe("load 2")
  })
})

it("builds pin paths from the samples root", () => {
  expect(defaultPins("/Music/Samples")[0]).toBe(
    "/Music/Samples/Sound Packs New/1 808s - Bass"
  )
})

it("tidies names the way the KO II stores them", () => {
  expect(tidyName("SM101 Hard Kick 04")).toBe("Hard Kick 04")
  expect(tidyName("Dropgun UKG Vocal Chop Smooth 12")).toBe("Chop Smooth 12")
})

it("finds a library file already on the KO II by its stored name", () => {
  expect(
    slotsNamed("/s/Hard Kick 04.wav", [
      { slot: 12, name: "Hard Kick 04" },
      { slot: 13, name: "other" },
    ])
  ).toEqual([12])
})

it("offers the next bank with room", () => {
  const sounds = new Map(
    Array.from({ length: 99 }, (_, i) => [
      i + 1,
      {
        slot: i + 1,
        bytes: 1000,
        name: `s${i}`,
        channels: 1,
        rate: 46875,
        crc: i,
        projects: [],
      },
    ])
  )
  expect(nextOpenBank(EMPTY_LOAD, sounds, 0, BANKS)).toBe(1)
})
