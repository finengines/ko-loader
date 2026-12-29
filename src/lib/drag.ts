import type { Sample } from "@/lib/api"

export type Dragged =
  { type: "samples"; samples: Sample[] } | { type: "slots"; slots: number[] }

let dragged: Dragged | null = null

export function startDrag(
  event: React.DragEvent,
  what: Dragged,
  label: string
) {
  dragged = what
  // WebKit only starts a drag if it carries some data.
  event.dataTransfer.setData("text/plain", label)
  event.dataTransfer.effectAllowed = "copyMove"
  const ghost = document.createElement("div")
  ghost.className =
    "fixed -top-20 left-0 max-w-64 truncate rounded-full bg-signal px-3 py-1.5 text-sm text-signal-foreground"
  ghost.textContent = label
  document.body.append(ghost)
  event.dataTransfer.setDragImage(ghost, -12, 12)
  setTimeout(() => ghost.remove())
}

export const endDrag = () => {
  dragged = null
}

export const currentDrag = () => dragged
