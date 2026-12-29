/**
 * Stands in for the app window when the interface runs in a browser, passing
 * commands to `cargo run --example bridge`. Never included in the real app.
 */
import { emit } from "@tauri-apps/api/event"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"

mockWindows("main")
mockIPC(
  async (command, args) => {
    if (command.startsWith("plugin:path")) return import.meta.env.VITE_HOME
    const response = await fetch(`/ipc/${command}`, {
      method: "POST",
      body: JSON.stringify(args ?? {}),
    })
    if (!response.ok) throw (await response.text()).replace(/^"|"$/g, "")
    return response.headers.get("Content-Type")?.includes("octet-stream")
      ? response.arrayBuffer()
      : response.json()
  },
  { shouldMockEvents: true }
)

setInterval(async () => {
  const response = await fetch("/ipc/events").catch(() => null)
  if (!response?.ok) return
  for (const event of await response.json()) await emit("sync-progress", event)
}, 150)

// For poking at from the browser console.
Object.assign(window, { ko: await import("@/store") })
