import { useEffect } from "react"
import { toast } from "sonner"

import { DevicePanel } from "@/components/device-panel"
import { Library } from "@/components/library"
import { SoundPanel } from "@/components/sound-panel"
import { SyncDialog } from "@/components/sync-dialog"
import { TopBar } from "@/components/top-bar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useShortcuts } from "@/hooks/use-shortcuts"
import { api } from "@/lib/api"
import { pollStatus, start, updateProgress } from "@/store"

const STATUS_EVERY = 1500

let started = false

export function App() {
  useShortcuts()

  useEffect(() => {
    if (!started) {
      started = true
      start().catch((error) => toast.error(String(error)))
    }
    const timer = setInterval(() => void pollStatus(), STATUS_EVERY)
    const listeners = [
      api.onProgress(updateProgress),
      api.onQuitBlocked(() =>
        toast.warning("Still talking to the KO II", {
          description: "Stop the transfer first, then quit",
        })
      ),
    ]
    return () => {
      clearInterval(timer)
      listeners.forEach((listener) => void listener.then((off) => off()))
    }
  }, [])

  return (
    <TooltipProvider delay={500}>
      <div className="flex h-full flex-col">
        <TopBar />
        <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_30rem] gap-px bg-border px-px pb-px">
          <div className="flex min-h-0 flex-col gap-3">
            <Library />
            <SoundPanel />
          </div>
          <DevicePanel />
        </main>
      </div>
      <SyncDialog />
      <Toaster position="top-center" />
    </TooltipProvider>
  )
}
