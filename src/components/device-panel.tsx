import { Undo2Icon, XIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useShallow } from "zustand/react/shallow"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useTotals } from "@/hooks/use-totals"
import {
  bankFor,
  bankOf,
  bankRange,
  BANKS,
  slotLabel,
  slotsIn,
} from "@/lib/banks"
import { currentDrag, endDrag, startDrag } from "@/lib/drag"
import {
  baseName,
  count,
  formatBytes,
  formatRate,
  withoutExtension,
} from "@/lib/format"
import { freeIn } from "@/lib/load"
import { infoOf } from "@/lib/measure"
import type { PickMode } from "@/lib/selection"
import { cn } from "@/lib/utils"
import {
  addToBank,
  clearLoad,
  moveSlots,
  moveToSlot,
  nameBank,
  pickSlot,
  placeAt,
  removeSlots,
  showBank,
  showView,
  slotOrder,
  subjectOf,
  useStore,
  type SlotParts,
  type View,
} from "@/store"

function Memory() {
  const capacity = useStore((s) => s.device?.capacity ?? 0)
  const live = useStore((s) => s.device?.live ?? false)
  const { free, freeAfter, addBytes, freedBytes, fits } = useTotals()
  if (!capacity) return null
  const share = (bytes: number) =>
    `${Math.max(0, Math.min(100, (bytes / capacity) * 100))}%`
  const kept = capacity - free - freedBytes

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-2xl">
          {!live && "about "}
          {freeAfter < 0 ? "0 KB" : formatBytes(freeAfter)}
          <span className="pl-1.5 text-sm text-muted-foreground">
            free{(addBytes > 0 || freedBytes > 0) && " after this load"}
          </span>
        </span>
        <span
          className={cn("text-muted-foreground", !fits && "text-destructive")}
        >
          {fits
            ? live
              ? `of ${formatBytes(capacity)}`
              : "connect for the exact figure"
            : `${formatBytes(-freeAfter + 262_144)} too much`}
        </span>
      </div>
      <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-input/50">
        <div className="bg-foreground" style={{ width: share(kept) }} />
        <div
          className={cn("bg-signal", !fits && "bg-destructive")}
          style={{ width: share(addBytes) }}
        />
      </div>
    </div>
  )
}

/** Highlights while something droppable is over it. */
function useDrop(onDrop: () => void) {
  const [over, setOver] = useState(false)
  return {
    over,
    handlers: {
      onDragOver: (event: React.DragEvent) => {
        if (!currentDrag()) return
        event.preventDefault()
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: React.DragEvent) => {
        event.preventDefault()
        setOver(false)
        onDrop()
        endDrag()
      },
    },
  }
}

function BankPad({ bank, isTarget }: { bank: number; isTarget: boolean }) {
  const name = useStore((s) => s.bankNames[bank])
  const isOpen = useStore((s) => s.view === "bank" && s.bank === bank)
  const { free, adding } = useStore(
    useShallow((s) => ({
      free: freeIn(s.load, s.sounds, bank),
      adding: slotsIn(bank).filter((slot) => s.load.staged[slot]).length,
    }))
  )
  const { over, handlers } = useDrop(() => {
    const drag = currentDrag()
    if (drag?.type === "samples") addToBank(bank, drag.samples)
    if (drag?.type === "slots") moveSlots(drag.slots, bank)
  })
  const size = slotsIn(bank).length
  const share = (n: number) => `${(n / size) * 100}%`

  return (
    <button
      aria-label={`Bank ${bank}, ${name}, ${free} free`}
      aria-pressed={isOpen}
      className={cn(
        "flex flex-col gap-1 rounded-2xl bg-background p-2.5 text-left ring-signal transition-colors outline-none ring-inset hover:bg-accent focus-visible:ring-2",
        isOpen && "bg-primary text-primary-foreground hover:bg-primary",
        isTarget && "ring-2",
        over && "bg-signal text-signal-foreground"
      )}
      onClick={() => showBank(bank)}
      {...handlers}
    >
      <span className="flex items-baseline justify-between">
        <span className="text-xl leading-none">{bank}</span>
        <span className="text-xs opacity-60">
          {free === 0 ? "full" : `${free} free`}
        </span>
      </span>
      <span className="truncate">{name}</span>
      <span className="flex h-1 gap-px overflow-hidden rounded-full bg-current/15">
        <span
          className="bg-current"
          style={{ width: share(size - free - adding) }}
        />
        <span className="bg-signal" style={{ width: share(adding) }} />
      </span>
    </button>
  )
}

function Banks() {
  // Where Enter would put the library sound in focus.
  const target = useStore((s) => {
    const subject = subjectOf(s)
    return subject?.type === "sample"
      ? bankFor(subject.sample.kind, s.bankNames)
      : null
  })
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {BANKS.map((bank) => (
        <BankPad key={bank} bank={bank} isTarget={bank === target} />
      ))}
    </div>
  )
}

function BankTitle() {
  const bank = useStore((s) => s.bank)
  const name = useStore((s) => s.bankNames[bank])
  return (
    <div className="flex items-center gap-1">
      <Input
        key={`${bank}-${name}`}
        aria-label="Bank name"
        title="Rename this bank"
        defaultValue={name}
        maxLength={14}
        spellCheck={false}
        className="h-7 w-28 border-transparent bg-transparent px-1.5 hover:border-input"
        onBlur={(event) => nameBank(bank, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur()
        }}
      />
      <span className="text-muted-foreground">{bankRange(bank)}</span>
    </div>
  )
}

function ViewBar() {
  const view = useStore((s) => s.view)
  const unusedOnly = useStore((s) => s.unusedOnly)
  const { changes } = useTotals()

  return (
    <div className="flex flex-col gap-1.5">
      <ToggleGroup
        size="sm"
        spacing={0.5}
        aria-label="Show"
        value={[view]}
        onValueChange={(value) => value[0] && showView(value[0] as View)}
      >
        {(
          [
            ["bank", "bank"],
            ["load", changes > 0 ? `this load · ${changes}` : "this load"],
            ["space", "free up space"],
          ] as const
        ).map(([value, label]) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="rounded-full px-3 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex h-7 items-center justify-between pr-1">
        {view === "bank" && <BankTitle />}
        {view === "load" && (
          <>
            <span className="px-1.5 text-muted-foreground">
              Nothing changes on the KO II until you send
            </span>
            {changes > 0 && (
              <Button variant="ghost" size="sm" onClick={clearLoad}>
                Clear
              </Button>
            )}
          </>
        )}
        {view === "space" && (
          <>
            <span className="px-1.5 text-muted-foreground">Biggest first</span>
            <Label className="font-light">
              <Switch
                size="sm"
                checked={unusedOnly}
                onCheckedChange={(on) => useStore.setState({ unusedOnly: on })}
              />
              not used in any project
            </Label>
          </>
        )}
      </div>
    </div>
  )
}

const modeOf = (event: React.MouseEvent): PickMode =>
  event.shiftKey ? "range" : event.metaKey ? "toggle" : "one"

function SlotRow({ slot }: { slot: number }) {
  const sound = useStore((s) => s.sounds.get(slot))
  const item = useStore((s) => s.load.staged[slot])
  const marked = useStore((s) => slot in s.load.removed) && !item
  const info = useStore((s) => {
    const staged = s.load.staged[slot]
    return staged && infoOf(s.measured, staged)
  })
  const failed = useStore((s) => (item ? s.failed[item.path] : undefined))
  const isPicked = useStore((s) => s.slots.picked.has(slot))
  const active = useStore((s) => s.pane === "slots" && s.slots.cursor === slot)
  const row = useRef<HTMLDivElement>(null)
  const isCursor = useStore((s) => s.slots.cursor === slot)

  useEffect(() => {
    if (isCursor) row.current?.scrollIntoView({ block: "nearest" })
  }, [isCursor])

  const { over, handlers } = useDrop(() => {
    const drag = currentDrag()
    if (drag?.type === "samples") {
      if (drag.samples.length === 1) placeAt(slot, drag.samples[0])
      else addToBank(bankOf(slot), drag.samples)
    }
    if (drag?.type === "slots" && drag.slots.length === 1)
      moveToSlot(drag.slots[0], slot)
    else if (drag?.type === "slots") moveSlots(drag.slots, bankOf(slot))
  })

  const name = item
    ? (item.name ?? info?.name ?? withoutExtension(baseName(item.path)))
    : sound?.name
  const details = item
    ? info && {
        stereo: info.settings.stereo && info.sourceStereo,
        rate: Math.min(info.settings.rate, info.sourceRate),
        bytes: info.bytes,
      }
    : sound && {
        stereo: sound.channels === 2,
        rate: sound.rate,
        bytes: sound.bytes,
      }
  const problem = failed ? "can't be read" : info?.tooLong ? "over 40 s" : null

  return (
    <div
      ref={row}
      role="option"
      aria-selected={isPicked}
      draggable={Boolean(item)}
      className={cn(
        "group/row flex h-7.5 shrink-0 items-center gap-2.5 rounded-md px-3",
        isPicked ? "bg-accent" : "hover:bg-accent/50",
        active && "bg-primary text-primary-foreground hover:bg-primary",
        over && "bg-signal text-signal-foreground"
      )}
      onClick={(event) => pickSlot(slot, modeOf(event))}
      onDragStart={(event) => {
        const { slots, load } = useStore.getState()
        const all = slots.picked.has(slot)
          ? [...slots.picked].filter((s) => load.staged[s])
          : [slot]
        startDrag(
          event,
          { type: "slots", slots: all },
          all.length > 1 ? count(all.length, "sound") : (name ?? "")
        )
      }}
      onDragEnd={endDrag}
      {...handlers}
    >
      <span
        className={cn(
          "w-7 shrink-0",
          item ? "text-signal" : "opacity-50",
          (active || over) && "text-inherit"
        )}
      >
        {slotLabel(slot)}
      </span>
      {name ? (
        <span className={cn("truncate", marked && "line-through opacity-50")}>
          {name}
        </span>
      ) : (
        <span className="opacity-30">empty</span>
      )}
      {item && sound && (
        <span className="min-w-0 truncate text-xs opacity-60">
          replaces {sound.name}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2.5 text-xs">
        {sound && sound.projects.length > 0 && (
          <span
            title="Used by a pad in these projects, as of your newest backup"
            className="opacity-60"
          >
            p{sound.projects.join(" ")}
          </span>
        )}
        {problem && (
          <span className={cn("text-destructive", active && "text-inherit")}>
            {problem}
          </span>
        )}
        {details && !problem && (
          <span className={cn("opacity-60", marked && "line-through")}>
            {details.stereo && "stereo "}
            {formatRate(details.rate)}
          </span>
        )}
        {details && (
          <span className={cn("w-12 text-right", marked && "line-through")}>
            {formatBytes(details.bytes)}
          </span>
        )}
        {item && !info && !failed && <Spinner className="size-3" />}
        {name && (
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn(
              "-mr-1.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
              marked && "opacity-100"
            )}
            aria-label={marked ? `Keep ${name}` : `Remove ${name}`}
            onClick={(event) => {
              event.stopPropagation()
              removeSlots([slot])
            }}
          >
            {marked ? <Undo2Icon /> : <XIcon />}
          </Button>
        )}
      </span>
    </div>
  )
}

function Slots() {
  const parts = useStore(
    useShallow((s): SlotParts => ({
      view: s.view,
      bank: s.bank,
      load: s.load,
      sounds: s.sounds,
      unusedOnly: s.unusedOnly,
    }))
  )
  const slots = useMemo(() => slotOrder(parts), [parts])
  const view = useStore((s) => s.view)

  if (slots.length === 0)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            {view === "load" ? "Your load is empty" : "Nothing to show"}
          </EmptyTitle>
          <EmptyDescription>
            {view === "load"
              ? "Pick a sound and press 0–9, or drag it onto a bank."
              : "Every sound here is used by one of your projects."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  return (
    <div
      role="listbox"
      aria-label="Slots"
      aria-multiselectable
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 pb-2"
    >
      {slots.map((slot) => (
        <SlotRow key={slot} slot={slot} />
      ))}
    </div>
  )
}

export function DevicePanel() {
  return (
    <section
      aria-label="KO II"
      className="flex min-h-0 flex-col gap-3 rounded-3xl bg-card pt-4"
    >
      <div className="flex flex-col gap-4 px-4">
        <Memory />
        <Banks />
        <ViewBar />
      </div>
      <Slots />
    </section>
  )
}
