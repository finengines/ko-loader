import { ArrowRightIcon, ChevronDownIcon, UsbIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useTotals } from "@/hooks/use-totals"
import { count, formatBytes, formatWait } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  connect,
  createLoad,
  deleteLoad,
  duplicateLoad,
  renameLoad,
  review,
  switchLoad,
  useStore,
} from "@/store"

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

function Loads() {
  const shelf = useStore((s) => s.shelf)
  const activeLoadId = useStore((s) => s.activeLoadId)
  const current = shelf.find((item) => item.id === activeLoadId)
  const name = current?.name ?? "this load"

  return (
    <div className="flex items-center gap-1">
      <Input
        key={`${activeLoadId}-${name}`}
        aria-label="Load name"
        title="Rename this load"
        defaultValue={name}
        maxLength={24}
        spellCheck={false}
        className="h-7 w-32 border-transparent bg-transparent px-1.5 hover:border-input"
        onBlur={(event) => renameLoad(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur()
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label="Saved loads" />
          }
        >
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
          <DropdownMenuGroup>
            {shelf.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onClick={() => switchLoad(item.id)}
              >
                {item.name}
                {item.id === activeLoadId && (
                  <span className="ml-auto text-xs text-muted-foreground">
                    open
                  </span>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={createLoad}>New load</DropdownMenuItem>
            <DropdownMenuItem onClick={duplicateLoad}>
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={deleteLoad}>
              {shelf.length < 2 ? "Clear this load" : "Delete this load"}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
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
      <Loads />
      <div className="pointer-events-none ml-auto text-muted-foreground">
        {parts.join(" · ")}
      </div>
      <Button size="lg" disabled={changes === 0} onClick={review}>
        Send to KO II
        <ArrowRightIcon data-icon="inline-end" />
      </Button>
    </header>
  )
}
