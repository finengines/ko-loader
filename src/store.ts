import { homeDir } from "@tauri-apps/api/path"
import { open } from "@tauri-apps/plugin-dialog"
import { toast } from "sonner"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import {
  api,
  type BackupInfo,
  type DeviceSound,
  type DeviceStatus,
  type Listing,
  type Report,
  type Sample,
  type Settings,
  type Snapshot,
  type SyncProgress,
} from "@/lib/api"
import {
  BANKS,
  bankFor,
  bankOf,
  DEFAULT_BANK_NAMES,
  slotLabel,
  slotsIn,
} from "@/lib/banks"
import { count, parentOf } from "@/lib/format"
import * as loads from "@/lib/load"
import {
  defaultPins,
  FIRST_LOAD,
  newId,
  nextLoadName,
  stash,
  type NamedLoad,
} from "@/lib/shelf"
import { FULL_RATE, infoOf, measure, type Measured } from "@/lib/measure"
import * as player from "@/lib/player"
import {
  nothing,
  only,
  pick,
  step,
  type PickMode,
  type Selection,
} from "@/lib/selection"

export const RATES = [21_000, 25_000, 30_000, FULL_RATE]
/** Must match the spare room kept in sync.rs. */
export const SPARE_BYTES = 256 * 1024
export const MAX_BACKUP_DAYS = 7
const UNDO_STEPS = 100
const SECONDS_PER_SOUND = 0.4

export type View = "bank" | "load" | "space"
export type Heard = "loaded" | "original"

export type SyncState =
  | { phase: "review" }
  | { phase: "running"; progress: SyncProgress | null; stopping: boolean }
  | { phase: "done"; report: Report }

type Saved = {
  roots: string[]
  backupFolder: string
  folder: string
  bankNames: string[]
  autoplay: boolean
  load: loads.Load
  pins: string[]
  pinsReady: boolean
  shelf: NamedLoad[]
  activeLoadId: string
  /** Learned from real sends, so time estimates get better. */
  bytesPerSecond: number
}

type State = Saved & {
  query: string
  kind: string | null
  listing: Listing
  scanning: boolean
  soundCount: number
  files: Selection<string>
  /** Changes to a library sound before it's been added. */
  draft: Partial<Settings>

  device: Snapshot | null
  sounds: Map<number, DeviceSound>
  backup: BackupInfo | null
  status: DeviceStatus
  connecting: boolean

  past: loads.Load[]
  bank: number
  view: View
  unusedOnly: boolean
  slots: Selection<number>
  pane: "library" | "slots"

  measured: Measured
  failed: Record<string, string>
  heard: Heard
  playing: player.Playback | null
  deviceWaves: Record<number, number[]>
  sync: SyncState | null
}

export const useStore = create<State>()(
  persist(
    (): State => ({
      roots: [],
      backupFolder: "",
      folder: "",
      bankNames: DEFAULT_BANK_NAMES,
      autoplay: true,
      load: loads.EMPTY_LOAD,
      pins: [],
      pinsReady: false,
      shelf: [FIRST_LOAD],
      activeLoadId: FIRST_LOAD.id,
      bytesPerSecond: 55_000,

      query: "",
      kind: null,
      listing: { folders: [], files: [], total: 0 },
      scanning: true,
      soundCount: 0,
      files: nothing(),
      draft: {},

      device: null,
      sounds: new Map(),
      backup: null,
      status: { pluggedIn: false, needsRestart: false },
      connecting: false,

      past: [],
      bank: 0,
      view: "bank",
      unusedOnly: true,
      slots: nothing(),
      pane: "library",

      measured: {},
      failed: {},
      heard: "loaded",
      playing: null,
      deviceWaves: {},
      sync: null,
    }),
    {
      name: "ko-loader",
      version: 2,
      partialize: (state): Saved => ({
        roots: state.roots,
        backupFolder: state.backupFolder,
        folder: state.folder,
        bankNames: state.bankNames,
        autoplay: state.autoplay,
        load: state.load,
        pins: state.pins,
        pinsReady: state.pinsReady,
        shelf: stash(state.shelf, state.activeLoadId, state.load),
        activeLoadId: state.activeLoadId,
        bytesPerSecond: state.bytesPerSecond,
      }),
      migrate: (persisted, version) => {
        const state = persisted as Saved
        if (version < 2) {
          const load = state.load ?? loads.EMPTY_LOAD
          return {
            ...state,
            pins: state.pins ?? [],
            pinsReady: false,
            shelf: [{ ...FIRST_LOAD, load }],
            activeLoadId: FIRST_LOAD.id,
          }
        }
        return state
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return
        state.pins ??= []
        state.pinsReady ??= false
        state.shelf ??= []
        if (state.shelf.length === 0) {
          state.shelf = [{ ...FIRST_LOAD, load: state.load }]
          state.activeLoadId = FIRST_LOAD.id
        }
        const active =
          state.shelf.find((item) => item.id === state.activeLoadId) ??
          state.shelf[0]
        state.activeLoadId = active.id
        state.load = active.load
      },
    }
  )
)

const get = useStore.getState
const set = useStore.setState
const say = (error: unknown) =>
  typeof error === "string" ? error : ((error as Error)?.message ?? `${error}`)

// ---- starting up

export async function start() {
  if (get().roots.length === 0) {
    const music = `${await homeDir()}/Documents/Music`.replace("//", "/")
    set({
      roots: [`${music}/Samples`],
      backupFolder: `${music}/EP 133 KO II`,
    })
  }
  if (!get().pinsReady && get().roots[0])
    set({ pins: defaultPins(get().roots[0]), pinsReady: true })
  if (get().shelf.length === 0)
    set({
      shelf: [{ ...FIRST_LOAD, load: get().load }],
      activeLoadId: FIRST_LOAD.id,
    })
  await Promise.all([scan(), loadBackup(), pollStatus()])
  void measureLoad()
}

export async function scan() {
  set({ scanning: true })
  try {
    set({ soundCount: await api.scan(get().roots) })
  } finally {
    set({ scanning: false })
  }
  const { roots, folder } = get()
  const known = roots.some((r) => folder === r || folder.startsWith(`${r}/`))
  await browse({ folder: known ? folder : homeFolder(roots) })
}

/** With several folders added, "" is the top level that lists them all. */
const homeFolder = (roots: string[]) => (roots.length === 1 ? roots[0] : "")

export async function addRoot() {
  const picked = await open({ directory: true, title: "Add a sample folder" })
  if (typeof picked !== "string") return
  const { roots, soundCount } = get()
  if (roots.some((r) => picked === r || picked.startsWith(`${r}/`))) {
    await browse({ folder: picked, query: "", kind: null })
    return
  }
  const kept = soundCount === 0 ? [] : roots
  set({ roots: [...kept.filter((r) => !r.startsWith(`${picked}/`)), picked] })
  await scan()
  await browse({ folder: picked, query: "", kind: null })
}

export async function removeRoot(root: string) {
  set({
    roots: get().roots.filter((r) => r !== root),
    pins: get().pins.filter(
      (pin) => pin !== root && !pin.startsWith(`${root}/`)
    ),
  })
  await scan()
}

export function pinFolder(path = get().folder) {
  if (!path) return
  const { pins } = get()
  if (pins.includes(path)) return
  set({ pins: [...pins, path], pinsReady: true })
}

export function unpinFolder(path: string) {
  set({ pins: get().pins.filter((pin) => pin !== path), pinsReady: true })
}

export function jumpPin(path: string) {
  void browse({ folder: path, query: "", kind: null })
}

// ---- library

export const rowsOf = (listing: Listing) => [
  ...listing.folders.map((folder) => folder.path),
  ...listing.files.map((file) => file.path),
]

let browseRequest = 0

export async function browse(
  change: Partial<Pick<State, "folder" | "query" | "kind">>,
  cursor?: string
) {
  set(change)
  const mine = ++browseRequest
  const { folder, query, kind, roots } = get()
  const atTop = folder === "" && !query.trim() && !kind
  const listing = atTop
    ? {
        folders: roots.map((path) => ({ path, count: 0 })),
        files: [],
        total: get().soundCount,
      }
    : await api.browse(folder, query, kind)
  if (mine !== browseRequest) return
  const rows = rowsOf(listing)
  const at = cursor && rows.includes(cursor) ? cursor : rows[0]
  set({ listing, files: at ? only(at) : nothing(), draft: {} })
}

export function goUp() {
  const { folder, roots, query, kind } = get()
  if (query || kind) return void browse({ query: "", kind: null })
  if (roots.includes(folder)) {
    if (roots.length > 1) void browse({ folder: "" }, folder)
  } else if (folder) void browse({ folder: parentOf(folder) }, folder)
}

export const isFolder = (path: string) =>
  get().listing.folders.some((folder) => folder.path === path)

const sampleAt = (path: string | null) =>
  get().listing.files.find((file) => file.path === path)

const pickedSamples = () => {
  const { listing, files } = get()
  return listing.files.filter((file) => files.picked.has(file.path))
}

export function pickFile(path: string, mode: PickMode = "one") {
  const files = pick(get().files, rowsOf(get().listing), path, mode)
  set({ files, pane: "library", draft: {} })
  if (mode === "one" && !isFolder(path)) focusSound(get().autoplay)
  else stopPlaying()
}

/** Adds what's picked, or `samples` if they were dragged in. */
export function addToBank(bank: number, samples: Sample[] = pickedSamples()) {
  const { load, sounds, draft, bankNames } = get()
  if (samples.length === 0) return
  const tweaks = { ...draft }
  const result = loads.addToBank(
    load,
    sounds,
    samples.map(({ path, isLoop }) => ({ path, isLoop, tweaks })),
    bank
  )
  const name = bankNames[bank]
  if (result.left > 0)
    toast.warning(
      result.slots.length > 0
        ? `${name} is full now. ${count(result.left, "sound")} didn't fit`
        : `${name} is full`,
      { description: "Remove something there, or pick another bank" }
    )
  else if (result.slots.length === 0)
    toast(
      samples.length === 1 ? `Already in ${name}` : `All already in ${name}`
    )
  if (result.slots.length === 0) return
  change(result.load)
  showSlots(bank, result.slots)
  void measureLoad()
  const { files, listing } = get()
  if (samples.length > 1 || files.cursor !== samples[0].path) return
  // Keep moving, so a folder can be sorted without touching the arrows.
  const next = step(files, rowsOf(listing), 1)
  if (next && next !== files.cursor) pickFile(next)
}

export function addToSuggested() {
  const { load, sounds, bankNames } = get()
  const bank = bankFor(sampleAt(get().files.cursor)?.kind ?? null, bankNames)
  if (bank === null) {
    toast("Press 0–9 to pick a bank for this one")
    return
  }
  if (loads.freeIn(load, sounds, bank) > 0) {
    addToBank(bank)
    return
  }
  const next = loads.nextOpenBank(load, sounds, bank, BANKS)
  if (next === null) {
    toast.warning("Every bank is full", {
      description: "Remove something, or mark sounds for removal",
    })
    return
  }
  toast(`${bankNames[bank]} is full, putting this in ${bankNames[next]}`)
  addToBank(next)
}

// ---- the load

function change(load: loads.Load) {
  const { load: before, past, shelf, activeLoadId } = get()
  if (load === before) return
  set({
    load,
    past: [...past, before].slice(-UNDO_STEPS),
    shelf: stash(shelf, activeLoadId, load),
  })
}

function showLoad(id: string) {
  const { shelf, activeLoadId, load, sounds } = get()
  const saved = stash(shelf, activeLoadId, load)
  const next = saved.find((item) => item.id === id)
  if (!next) return
  const { load: checked } = loads.reconcile(next.load, sounds)
  set({
    shelf: stash(saved, id, checked),
    activeLoadId: id,
    load: checked,
    past: [],
    view: "load",
  })
  void measureLoad()
}

export function switchLoad(id: string) {
  if (id !== get().activeLoadId) showLoad(id)
}

export function createLoad() {
  const { shelf, activeLoadId, load } = get()
  const item = {
    id: newId(),
    name: nextLoadName(shelf),
    load: loads.EMPTY_LOAD,
  }
  set({ shelf: [...stash(shelf, activeLoadId, load), item] })
  showLoad(item.id)
}

export function renameLoad(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return
  const { shelf, activeLoadId } = get()
  set({
    shelf: shelf.map((item) =>
      item.id === activeLoadId ? { ...item, name: trimmed.slice(0, 24) } : item
    ),
  })
}

export function duplicateLoad() {
  const { shelf, activeLoadId, load } = get()
  const current = shelf.find((item) => item.id === activeLoadId)
  const item = {
    id: newId(),
    name: `${current?.name ?? "load"} copy`.slice(0, 24),
    load,
  }
  set({ shelf: [...stash(shelf, activeLoadId, load), item] })
  showLoad(item.id)
}

export function deleteLoad() {
  const { shelf, activeLoadId, load } = get()
  if (shelf.length < 2) {
    change(loads.EMPTY_LOAD)
    return
  }
  const saved = stash(shelf, activeLoadId, load).filter(
    (item) => item.id !== activeLoadId
  )
  set({ shelf: saved })
  showLoad(saved[0].id)
}

export function undo() {
  const past = [...get().past]
  const load = past.pop()
  if (!load) return
  // The device may have changed since, so check rather than trust old slots.
  const checked = loads.reconcile(load, get().sounds).load
  set({
    load: checked,
    past,
    shelf: stash(get().shelf, get().activeLoadId, checked),
  })
  void measureLoad()
}

export function clearLoad() {
  change(loads.EMPTY_LOAD)
  toast("Load cleared", { action: { label: "Undo", onClick: undo } })
}

function showSlots(bank: number, slots: number[]) {
  set({
    bank,
    slots: {
      cursor: slots[slots.length - 1],
      anchor: slots[0],
      picked: new Set(slots),
    },
  })
}

export function placeAt(slot: number, sample: Sample) {
  const { load, sounds, draft } = get()
  change(loads.placeAt(load, sounds, { ...sample, tweaks: draft }, slot))
  showSlots(bankOf(slot), [slot])
  void measureLoad()
}

export function moveSlots(from: number[], bank: number) {
  const { load, sounds, bankNames } = get()
  const result = loads.moveToBank(load, sounds, from, bank)
  if (result.slots.length === 0) {
    if (from.some((slot) => load.staged[slot] && bankOf(slot) !== bank))
      toast.warning(`${bankNames[bank]} is full`)
    return
  }
  change(result.load)
  showSlots(bank, result.slots)
}

export function moveToSlot(from: number, to: number) {
  change(loads.moveToSlot(get().load, get().sounds, from, to))
  showSlots(bankOf(to), [to])
}

export function removeSlots(slots: number[]) {
  const { load, sounds } = get()
  const allMarked = slots.every((s) => s in load.removed && !load.staged[s])
  change(
    allMarked ? loads.keep(load, slots) : loads.remove(load, sounds, slots)
  )
}

export function rename(slot: number, name: string) {
  const { load } = get()
  const item = load.staged[slot]
  if (!item) return
  const staged = { ...item, name: name.trim() || undefined }
  change({ ...load, staged: { ...load.staged, [slot]: staged } })
}

const missing = new Set<string>()

/** Works out size and settings for anything staged that doesn't have them. */
async function measureLoad() {
  const items = Object.values(get().load.staged).filter(
    (item) => !infoOf(get().measured, item)
  )
  await Promise.all(items.map((item) => measureOne(item).catch(() => {})))
}

async function measureOne(item: Parameters<typeof measure>[0], urgent = false) {
  try {
    return await measure(
      item,
      () => get().measured,
      (results) => set((s) => ({ measured: { ...s.measured, ...results } })),
      urgent
    )
  } catch (error) {
    if (!missing.has(item.path)) {
      missing.add(item.path)
      set((s) => ({ failed: { ...s.failed, [item.path]: say(error) } }))
    }
    throw error
  }
}

// ---- the sound in focus

export type Subject =
  | { type: "sample"; sample: Sample; tweaks: Partial<Settings>; count: number }
  | { type: "staged"; slot: number; item: loads.Staged; count: number }
  | { type: "device"; sound: DeviceSound; count: number }

export function subjectOf(state: State): Subject | null {
  if (state.pane === "library") {
    const { files, listing, draft } = state
    const sample = listing.files.find((file) => file.path === files.cursor)
    return sample
      ? { type: "sample", sample, tweaks: draft, count: files.picked.size }
      : null
  }
  const { cursor, picked } = state.slots
  if (cursor === null) return null
  const item = state.load.staged[cursor]
  if (item) {
    const staged = [...picked].filter((slot) => state.load.staged[slot])
    return { type: "staged", slot: cursor, item, count: staged.length }
  }
  const sound = state.sounds.get(cursor)
  return sound ? { type: "device", sound, count: picked.size } : null
}

/** The library sound or staged sound in focus, with its settings. */
export const tunedOf = (subject: Subject | null) =>
  subject?.type === "sample"
    ? { ...subject.sample, tweaks: subject.tweaks }
    : subject?.type === "staged"
      ? subject.item
      : null

let focusTimer = 0

/** Held arrow keys fly past sounds without decoding every one of them. */
function focusSound(play: boolean) {
  stopPlaying()
  clearTimeout(focusTimer)
  focusTimer = window.setTimeout(() => {
    if (play) void audition()
    else {
      const tuned = tunedOf(subjectOf(get()))
      if (tuned) measureOne(tuned, true).catch(() => {})
    }
  }, 45)
}

export async function audition() {
  const { heard } = get()
  const subject = subjectOf(get())
  if (!subject) return
  const tuned = tunedOf(subject)
  if (tuned && heard === "original") measureOne(tuned, true).catch(() => {})
  try {
    const playing = await player.play(
      async () => {
        if (subject.type === "device") return api.deviceSound(subject.sound)
        if (heard === "original") return api.original(tuned!.path)
        const { settings } = await measureOne(tuned!, true)
        return api.prepared(tuned!.path, settings)
      },
      () => set({ playing: null })
    )
    if (!playing) return
    set({ playing })
    if (subject.type === "device")
      set((s) => ({
        deviceWaves: { ...s.deviceWaves, [subject.sound.crc]: playing.wave },
      }))
  } catch (error) {
    if (subject.type === "device")
      toast.error(`Can't play ${subject.sound.name}`, {
        description: say(error),
      })
  }
}

export function stopPlaying() {
  player.stop()
  if (get().playing) set({ playing: null })
}

export function togglePlaying() {
  if (get().playing) stopPlaying()
  else void audition()
}

export function hear(heard: Heard) {
  set({ heard })
  void audition()
}

/** Changes the sound in focus, or everything selected. `null` resets it. */
export function tune(change: Partial<Settings> | null) {
  const state = get()
  if (state.pane === "library") {
    set({ draft: change ? { ...state.draft, ...change } : {} })
  } else {
    const slots = [...state.slots.picked]
    const next = loads.tweak(state.load, slots, change)
    set({
      load: next,
      past: [...state.past, state.load].slice(-UNDO_STEPS),
      shelf: stash(state.shelf, state.activeLoadId, next),
    })
    void measureLoad()
  }
  if (get().autoplay) focusSound(true)
  else focusSound(false)
}

export function stepRate(by: number) {
  const tuned = tunedOf(subjectOf(get()))
  const info = tuned && infoOf(get().measured, tuned)
  if (!info) return
  const choices = ratesFor(info.sourceRate)
  const at = choices.findIndex((rate) => rate >= info.settings.rate)
  const next = choices[(at === -1 ? choices.length - 1 : at) + by]
  if (next) tune({ rate: next })
}

/** Going above the source's own rate adds size but no quality. */
export const ratesFor = (sourceRate: number) => [
  ...RATES.filter((rate) => rate < Math.min(sourceRate, FULL_RATE)),
  FULL_RATE,
]

export function flip(setting: "stereo" | "trim" | "level") {
  const tuned = tunedOf(subjectOf(get()))
  const info = tuned && infoOf(get().measured, tuned)
  if (!info || (setting === "stereo" && !info.sourceStereo)) return
  tune({ [setting]: !info.settings[setting] })
}

// ---- slots

export type SlotParts = Pick<
  State,
  "view" | "load" | "sounds" | "unusedOnly" | "bank"
>

export function slotOrder(state: SlotParts): number[] {
  const { view, load, sounds, unusedOnly, bank } = state
  if (view === "bank") return slotsIn(bank)
  if (view === "load")
    return [
      ...new Set([
        ...Object.keys(load.staged).map(Number),
        ...Object.keys(load.removed).map(Number),
      ]),
    ].sort((a, b) => a - b)
  return [...sounds.values()]
    .filter((sound) => !unusedOnly || sound.projects.length === 0)
    .sort((a, b) => b.bytes - a.bytes)
    .map((sound) => sound.slot)
}

export function pickSlot(slot: number, mode: PickMode = "one") {
  const slots = pick(get().slots, slotOrder(get()), slot, mode)
  set({ slots, pane: "slots" })
  if (mode === "one") focusSound(get().autoplay)
  else stopPlaying()
}

export const showBank = (bank: number) =>
  set({ bank, view: "bank", slots: nothing() })

export const showView = (view: View) => set({ view, slots: nothing() })

export function nameBank(bank: number, name: string) {
  const bankNames = [...get().bankNames]
  bankNames[bank] = name.trim() || DEFAULT_BANK_NAMES[bank]
  set({ bankNames })
}

// ---- device

export async function loadBackup() {
  try {
    const backup = await api.loadBackup(get().backupFolder)
    set({ backup })
    if (backup && !get().device?.live) applySnapshot(backup.snapshot)
  } catch (error) {
    toast.error("Couldn't read your newest backup", { description: say(error) })
  }
}

export async function chooseBackupFolder() {
  const picked = await open({ directory: true, title: "Your backup folder" })
  if (typeof picked !== "string") return
  set({ backupFolder: picked })
  await loadBackup()
}

function applySnapshot(device: Snapshot) {
  const sounds = new Map(device.sounds.map((sound) => [sound.slot, sound]))
  const { load, moved, dropped } = loads.reconcile(get().load, sounds)
  set({
    device,
    sounds,
    load,
    shelf: stash(get().shelf, get().activeLoadId, load),
  })
  if (moved.length > 0)
    toast(`${count(moved.length, "sound")} moved to free slots`, {
      description: `Their old slots are in use now. See ${moved.slice(0, 5).map(slotLabel).join(", ")}`,
    })
  if (dropped.length > 0)
    toast.warning(`${count(dropped.length, "sound")} left out of your load`, {
      description: "Those banks have filled up since you added them",
    })
}

/** Reads the list of sounds. Changes nothing on the device. */
export async function connect() {
  if (get().connecting) return
  set({ connecting: true })
  try {
    applySnapshot(await api.connect())
  } catch (error) {
    toast.error("Couldn't connect", { description: say(error) })
  } finally {
    set({ connecting: false })
    void pollStatus()
  }
}

export async function pollStatus() {
  if (get().sync?.phase === "running") return
  const status = await api.status()
  const before = get().status
  if (
    status.pluggedIn !== before.pluggedIn ||
    status.needsRestart !== before.needsRestart
  )
    set({ status })
  const { device } = get()
  if (device?.live && (!status.pluggedIn || status.needsRestart))
    set({ device: { ...device, live: false } })
}

// ---- sending

export function review() {
  stopPlaying()
  set({ sync: { phase: "review" } })
  void loadBackup()
}

export const closeSync = () => set({ sync: null })

export const updateProgress = (progress: SyncProgress) =>
  set(({ sync }) =>
    sync?.phase === "running" ? { sync: { ...sync, progress } } : {}
  )

export function stopSync() {
  void api.cancelSync()
  set(({ sync }) =>
    sync?.phase === "running" ? { sync: { ...sync, stopping: true } } : {}
  )
}

export async function send() {
  const { load, sounds, measured } = get()
  const { removing } = loads.summarise(load, sounds)
  const add = Object.entries(load.staged).flatMap(([slot, item]) => {
    const info = infoOf(measured, item)
    if (!info) return []
    const name = item.name ?? info.name
    return [
      { slot: Number(slot), path: item.path, name, settings: info.settings },
    ]
  })
  const expected = Object.fromEntries(
    [...sounds.values()].map((sound) => [sound.slot, sound.bytes])
  )
  const bytes = totals(get()).addBytes
  const startedAt = performance.now()
  set({ sync: { phase: "running", progress: null, stopping: false } })
  let report: Report
  try {
    report = await api.sync(removing, add, expected)
  } catch (error) {
    report = { added: [], removed: [], cancelled: false, problem: say(error) }
  }
  const seconds = (performance.now() - startedAt) / 1000
  const complete = !report.problem && !report.cancelled
  if (complete && bytes > 500_000)
    set({
      bytesPerSecond:
        bytes / Math.max(1, seconds - add.length * SECONDS_PER_SOUND),
    })
  const live = get().device
  const settled = loads.settle(get().load, report.added, report.removed)
  set({
    load: settled,
    shelf: stash(get().shelf, get().activeLoadId, settled),
    past: [],
    sync: { phase: "done", report },
    device: live && { ...live, live: false },
  })
  await pollStatus()
  if (!get().status.needsRestart && get().status.pluggedIn) await connect()
}

export type TotalParts = Pick<
  State,
  "load" | "sounds" | "measured" | "failed" | "device" | "bytesPerSecond"
>

export function totals(state: TotalParts) {
  const { load, sounds, measured, failed, device, bytesPerSecond } = state
  const summary = loads.summarise(load, sounds)
  const items = Object.entries(load.staged)
  let addBytes = 0
  let addSpace = 0
  let measuring = 0
  const broken: number[] = []
  for (const [slot, item] of items) {
    const info = infoOf(measured, item)
    if (info) {
      addBytes += info.bytes
      addSpace += loads.spaceFor(info.bytes)
    }
    if (failed[item.path] || info?.tooLong) broken.push(Number(slot))
    else if (!info) measuring++
  }
  const free = device?.free ?? 0
  const freeAfter = free + summary.freedBytes - addSpace
  return {
    ...summary,
    addBytes,
    measuring,
    broken,
    free,
    freeAfter,
    fits: items.length === 0 || freeAfter >= SPARE_BYTES,
    changes: summary.adding.length + summary.removing.length,
    seconds:
      addBytes / bytesPerSecond +
      (items.length + summary.removing.length) * SECONDS_PER_SOUND,
  }
}
