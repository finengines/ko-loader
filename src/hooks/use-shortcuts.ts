import { useEffect } from "react"

import {
  addToBank,
  addToSuggested,
  browse,
  flip,
  goUp,
  hear,
  isFolder,
  moveSlots,
  pickFile,
  pickSlot,
  removeSlots,
  rowsOf,
  slotOrder,
  stepRate,
  stopPlaying,
  togglePlaying,
  undo,
  useStore,
} from "@/store"
import { step } from "@/lib/selection"

export const SEARCH_ID = "library-search"

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("input, textarea") !== null

function selectAll() {
  const state = useStore.getState()
  if (state.pane === "library") {
    const paths = state.listing.files.map((file) => file.path)
    if (paths.length > 0)
      useStore.setState({
        files: { cursor: paths[0], anchor: paths[0], picked: new Set(paths) },
      })
    return
  }
  const slots = slotOrder(state).filter(
    (slot) => state.sounds.has(slot) || state.load.staged[slot]
  )
  if (slots.length > 0)
    useStore.setState({
      slots: { cursor: slots[0], anchor: slots[0], picked: new Set(slots) },
    })
}

function move(by: number, extend: boolean) {
  const state = useStore.getState()
  const mode = extend ? "range" : "one"
  if (state.pane === "library") {
    const next = step(state.files, rowsOf(state.listing), by)
    if (next !== null) pickFile(next, mode)
  } else {
    const next = step(state.slots, slotOrder(state), by)
    if (next !== null) pickSlot(next, mode)
  }
}

const PLAIN_KEYS: Record<string, () => void> = {
  "/": () => document.getElementById(SEARCH_ID)?.focus(),
  "[": () => stepRate(-1),
  "]": () => stepRate(1),
  m: () => flip("stereo"),
  t: () => flip("trim"),
  l: () => flip("level"),
  x: () => hear(useStore.getState().heard === "loaded" ? "original" : "loaded"),
  " ": togglePlaying,
  Escape: stopPlaying,
}

function onKeyDown(event: KeyboardEvent) {
  const state = useStore.getState()
  if (state.sync || event.defaultPrevented) return
  const { key, metaKey, shiftKey } = event
  if (metaKey && key === "f") {
    event.preventDefault()
    document.getElementById(SEARCH_ID)?.focus()
    return
  }
  if (isTyping(event.target)) return
  // Leave buttons reached with Tab working the way they normally do.
  const onButton =
    event.target instanceof HTMLElement &&
    event.target.closest("button, [role=switch]") !== null
  if (onButton && (key === " " || key === "Enter" || key.startsWith("Arrow")))
    return

  const inLibrary = state.pane === "library"
  const run = (action: () => void) => {
    event.preventDefault()
    action()
  }

  if (metaKey) {
    if (key === "z") run(undo)
    else if (key === "a") run(selectAll)
    return
  }
  if (event.ctrlKey || event.altKey) return
  if (/^[0-9]$/.test(key)) {
    const bank = Number(key)
    return run(() =>
      inLibrary ? addToBank(bank) : moveSlots([...state.slots.picked], bank)
    )
  }
  if (key === "ArrowDown") return run(() => move(1, shiftKey))
  if (key === "ArrowUp") return run(() => move(-1, shiftKey))
  if (key === "PageDown") return run(() => move(15, shiftKey))
  if (key === "PageUp") return run(() => move(-15, shiftKey))
  if (key === "Backspace" || key === "Delete") {
    if (!inLibrary) run(() => removeSlots([...state.slots.picked]))
    return
  }
  if (inLibrary) {
    const cursor = state.files.cursor
    const folder = cursor !== null && isFolder(cursor)
    if (key === "ArrowLeft") return run(goUp)
    if (key === "ArrowRight" || key === "Enter") {
      if (folder) return run(() => void browse({ folder: cursor }))
      if (key === "Enter") return run(addToSuggested)
    }
  }
  if (PLAIN_KEYS[key]) run(PLAIN_KEYS[key])
}

/** After a mouse click, hand the keyboard back to the lists. */
function releaseFocus() {
  const active = document.activeElement
  if (active instanceof HTMLElement && !isTyping(active)) active.blur()
}

export function useShortcuts() {
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("click", releaseFocus)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("click", releaseFocus)
    }
  }, [])
}
