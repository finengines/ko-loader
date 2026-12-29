import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

export type Settings = {
  stereo: boolean
  rate: number
  trim: boolean
  level: boolean
}

export type Sample = { path: string; kind: string | null; isLoop: boolean }
export type Folder = { path: string; count: number }
export type Listing = { folders: Folder[]; files: Sample[]; total: number }

export type Prepared = {
  name: string
  settings: Settings
  suggested: Settings
  bytes: number
  seconds: number
  gainDb: number
  sourceRate: number
  sourceStereo: boolean
  fullBytes: number
  tooLong: boolean
  wave: number[]
}

export type DeviceSound = {
  slot: number
  bytes: number
  name: string
  channels: number
  rate: number
  crc: number
  /** Projects with a pad using this sound, as of the newest backup. */
  projects: number[]
}

export type Snapshot = {
  /** False when it comes from a backup instead of the device itself. */
  live: boolean
  firmware: string
  capacity: number
  free: number
  sounds: DeviceSound[]
}

export type BackupInfo = {
  name: string
  modifiedMs: number
  ageDays: number
  snapshot: Snapshot
}

export type DeviceStatus = { pluggedIn: boolean; needsRestart: boolean }

export type Addition = {
  slot: number
  path: string
  name: string
  settings: Settings
}

export type SyncProgress = {
  stage: "checking" | "copying" | "removing" | "sending"
  slot: number | null
  sent: number
  total: number
}

export type Report = {
  added: number[]
  removed: number[]
  cancelled: boolean
  problem: string | null
}

export const api = {
  scan: (roots: string[]) => invoke<number>("library_scan", { roots }),
  browse: (folder: string, query: string, kind: string | null) =>
    invoke<Listing>("library_browse", { folder, query, kind }),
  original: (path: string) => invoke<ArrayBuffer>("sample_original", { path }),
  prepare: (path: string, isLoop: boolean, settings: Settings | null) =>
    invoke<Prepared>("sample_prepare", { path, isLoop, settings }),
  prepared: (path: string, settings: Settings) =>
    invoke<ArrayBuffer>("sample_prepared", { path, settings }),
  deviceSound: (sound: DeviceSound) =>
    invoke<ArrayBuffer>("sound_preview", {
      crc: sound.crc,
      bytes: sound.bytes,
    }),
  status: () => invoke<DeviceStatus>("device_status"),
  loadBackup: (folder: string) =>
    invoke<BackupInfo | null>("backup_load", { folder }),
  connect: () => invoke<Snapshot>("device_connect"),
  sync: (remove: number[], add: Addition[], expected: Record<number, number>) =>
    invoke<Report>("sync_start", { remove, add, expected }),
  cancelSync: () => invoke<void>("sync_cancel"),
  onProgress: (handler: (progress: SyncProgress) => void) =>
    listen<SyncProgress>("sync-progress", (event) => handler(event.payload)),
  onQuitBlocked: (handler: () => void) => listen("quit-blocked", handler),
}
