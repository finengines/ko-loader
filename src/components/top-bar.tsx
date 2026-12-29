import { ArrowRightIcon, UsbIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useTotals } from "@/hooks/use-totals"
import { count, formatBytes, formatWait } from "@/lib/format"
import { cn } from "@/lib/utils"
import { connect, review, useStore } from "@/store"

function DeviceStatus() {
  const { pluggedIn, needsRestart } = useStore((s) => s.status)
  const live = useStore((s) => s.device?.live ?? false)
  const backup = useStore((s) => s.backup)
  const connecting = useStore((s) => s.connecting)

  const text = needsRestart
    ? "KO II stopped answering. Turn it off and on again"
    : live
      ? "KO II connected"
      : backup
        ? `Showing your backup from ${new Date(backup.modifiedMs).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
        : "No KO II connected"

  return (
    <div className="flex items-center gap-3">
      <span
        className={cn(
          "flex items-center gap-2 text-muted-foreground",
          needsRestart && "text-destructive"
        )}
      >
        <span
          className={cn(
            "size-1.5 rounded-full bg-input",
            live && "bg-signal",
            needsRestart && "bg-destructive"
          )}
        />
        {text}
      </span>
      {!live && pluggedIn && !needsRestart && (
        <Button
          variant="outline"
          size="sm"
          disabled={connecting}
          onClick={() => void connect()}
        >
          {connecting ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <UsbIcon data-icon="inline-start" />
          )}
          Connect
        </Button>
      )}
    </div>
  )
}

export function TopBar() {
  const { changes, adding, removing, addBytes, measuring, seconds } =
    useTotals()

  const parts = [
    adding.length > 0 && `${count(adding.length, "sound")} in`,
    removing.length > 0 && `${removing.length} out`,
    addBytes > 0 && formatBytes(addBytes),
    measuring > 0 ? "measuring" : changes > 0 && formatWait(seconds),
  ].filter(Boolean)

  return (
    <header
      data-tauri-drag-region
      className="flex h-13 shrink-0 items-center gap-6 pr-3 pl-22"
    >
      <h1 className="pointer-events-none text-base">ko loader</h1>
      <DeviceStatus />
      <div className="pointer-events-none ml-auto text-muted-foreground">
        {parts.join(" · ")}
      </div>
      <Button
        size="lg"
        className="rounded-full px-4"
        disabled={changes === 0}
        onClick={review}
      >
        Send to KO II
        <ArrowRightIcon data-icon="inline-end" />
      </Button>
    </header>
  )
}
