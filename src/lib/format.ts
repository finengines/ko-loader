export function formatBytes(bytes: number) {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

export function formatSeconds(seconds: number) {
  if (seconds < 10) return `${seconds.toFixed(2)} s`
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`
}

/** For waits, where the exact second would be false precision. */
export function formatWait(seconds: number) {
  if (seconds < 8) return "a few seconds"
  if (seconds < 55) return `about ${Math.ceil(seconds / 5) * 5} seconds`
  const minutes = Math.max(1, Math.round(seconds / 60))
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`
}

export const formatRate = (rate: number) =>
  `${(rate / 1000).toFixed(rate % 1000 ? 1 : 0)}k`

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en")} ${n === 1 ? one : many}`

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

export const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"))

export const withoutExtension = (name: string) => name.replace(/\.[^.]+$/, "")

/** Same 16-character name the KO II will store. Matches tidy_name in commands.rs. */
export function tidyName(name: string) {
  const clean = [...name]
    .map((c) => (/[A-Za-z0-9#+&']/.test(c) ? c : " "))
    .join("")
  const words = clean.split(/\s+/).filter(Boolean)
  while (words.length > 1 && words.join(" ").length > 16) words.shift()
  const tidy = words.join(" ").slice(0, 16)
  return tidy || "sample"
}

export function slotsNamed(
  path: string,
  sounds: Iterable<{ slot: number; name: string }>
) {
  const want = tidyName(withoutExtension(baseName(path))).toLowerCase()
  return [...sounds]
    .filter((sound) => sound.name.toLowerCase() === want)
    .map((sound) => sound.slot)
}
