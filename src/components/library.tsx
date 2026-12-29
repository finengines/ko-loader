import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ChevronLeftIcon,
  CornerDownLeftIcon,
  FolderIcon,
  FolderPlusIcon,
  PinIcon,
  RepeatIcon,
  SearchIcon,
  Volume2Icon,
  VolumeOffIcon,
  XIcon,
} from "lucide-react"
import { useEffect, useMemo, useRef } from "react"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { SEARCH_ID } from "@/hooks/use-shortcuts"
import type { Folder, Sample } from "@/lib/api"
import { bankFor, KINDS, slotLabel } from "@/lib/banks"
import { endDrag, startDrag } from "@/lib/drag"
import {
  baseName,
  count,
  parentOf,
  slotsNamed,
  withoutExtension,
} from "@/lib/format"
import { freeIn } from "@/lib/load"
import type { PickMode } from "@/lib/selection"
import { cn } from "@/lib/utils"
import {
  addRoot,
  addToBank,
  browse,
  goUp,
  jumpPin,
  pickFile,
  pinFolder,
  removeRoot,
  unpinFolder,
  useStore,
} from "@/store"

const ROW_HEIGHT = 30

const modeOf = (event: React.MouseEvent): PickMode =>
  event.shiftKey ? "range" : event.metaKey ? "toggle" : "one"

function Search() {
  const query = useStore((s) => s.query)
  const folder = useStore((s) => s.folder)
  const soundCount = useStore((s) => s.soundCount)

  return (
    <InputGroup className="h-10 bg-popover px-1">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        id={SEARCH_ID}
        value={query}
        spellCheck={false}
        autoComplete="off"
        placeholder={
          soundCount
            ? `Search ${folder ? baseName(folder) : count(soundCount, "sound")}`
            : "Search"
        }
        onChange={(event) => void browse({ query: event.target.value })}
        onKeyDown={(event) => {
          if (["ArrowDown", "Enter", "Escape"].includes(event.key)) {
            event.preventDefault()
            if (event.key === "Escape" && query) void browse({ query: "" })
            else event.currentTarget.blur()
            useStore.setState({ pane: "library" })
          }
        }}
      />
      <InputGroupAddon align="inline-end">
        {query ? (
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => void browse({ query: "" })}
          >
            <XIcon />
          </InputGroupButton>
        ) : (
          <Kbd>/</Kbd>
        )}
      </InputGroupAddon>
    </InputGroup>
  )
}

function KindFilter() {
  const kind = useStore((s) => s.kind)
  return (
    <ToggleGroup
      size="sm"
      spacing={0.5}
      className="flex-wrap"
      aria-label="Kind of sound"
      value={kind ? [kind] : []}
      onValueChange={(value) => void browse({ kind: value[0] ?? null })}
    >
      {KINDS.map((name) => (
        <ToggleGroupItem
          key={name}
          value={name}
          className="px-2.5 text-muted-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {name}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function Pins() {
  const pins = useStore((s) => s.pins)
  const folder = useStore((s) => s.folder)
  const canPin = Boolean(folder) && !pins.includes(folder)

  if (pins.length === 0 && !canPin) return null
  return (
    <div className="flex flex-wrap items-center gap-1">
      {pins.map((path) => {
        const on = folder === path || folder.startsWith(`${path}/`)
        return (
          <span key={path} className="group/pin flex items-center">
            <Button
              size="xs"
              variant={on ? "default" : "ghost"}
              className="max-w-36"
              onClick={() => jumpPin(path)}
            >
              <span className="truncate">{baseName(path)}</span>
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="opacity-0 group-hover/pin:opacity-100"
              aria-label={`Unpin ${baseName(path)}`}
              onClick={() => unpinFolder(path)}
            >
              <XIcon />
            </Button>
          </span>
        )
      })}
      {canPin && (
        <Button size="xs" variant="ghost" onClick={() => pinFolder()}>
          <PinIcon data-icon="inline-start" />
          Pin this folder
        </Button>
      )}
    </div>
  )
}

function Crumbs() {
  const folder = useStore((s) => s.folder)
  const roots = useStore((s) => s.roots)
  const total = useStore((s) => s.listing.total)
  const autoplay = useStore((s) => s.autoplay)
  const searching = useStore((s) => Boolean(s.query.trim() || s.kind))
  const root = roots.find((r) => folder === r || folder.startsWith(`${r}/`))
  const above = root ? folder.slice(root.length).split("/").filter(Boolean) : []
  const crumbs = [
    ...(roots.length > 1 ? [{ name: "library", path: "" }] : []),
    ...(root ? [{ name: baseName(root), path: root }] : []),
    ...above.map((name, i) => ({
      name,
      path: [root, ...above.slice(0, i + 1)].join("/"),
    })),
  ]

  return (
    <div className="flex h-8 items-center gap-1 px-2">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Up a folder"
        disabled={crumbs.length < 2 && !searching}
        onClick={goUp}
      >
        <ChevronLeftIcon />
      </Button>
      <nav
        aria-label="Folder"
        className="flex min-w-0 flex-1 items-center text-muted-foreground"
      >
        {crumbs.map((crumb, i) => (
          <button
            key={crumb.path}
            className={cn(
              "min-w-8 truncate rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              i === crumbs.length - 1 && "shrink-0 text-foreground"
            )}
            onClick={() =>
              void browse({ folder: crumb.path, query: "", kind: null })
            }
          >
            {i > 0 && <span className="pr-2 text-input">/</span>}
            {crumb.name}
          </button>
        ))}
      </nav>
      <span className="shrink-0 text-muted-foreground">
        {searching && "found "}
        {count(total, "sound")}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Add a sample folder"
              onClick={() => void addRoot()}
            />
          }
        >
          <FolderPlusIcon />
        </TooltipTrigger>
        <TooltipContent>Add a sample folder</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Play sounds as you move"
              aria-pressed={autoplay}
              onClick={() => useStore.setState({ autoplay: !autoplay })}
            />
          }
        >
          {autoplay ? <Volume2Icon /> : <VolumeOffIcon />}
        </TooltipTrigger>
        <TooltipContent>
          {autoplay ? "Plays as you move" : "Silent until you press space"}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

type RowProps = { active: boolean; picked: boolean }

const rowClass = ({ active, picked }: RowProps) =>
  cn(
    "group/row flex h-full items-center gap-2.5 px-3",
    picked ? "bg-accent" : "hover:bg-accent/50",
    active && "bg-primary text-primary-foreground hover:bg-primary"
  )

function FolderRow({ folder, ...row }: RowProps & { folder: Folder }) {
  const isRoot = useStore((s) => s.folder === "" && s.roots.length > 1)
  return (
    <div
      className={rowClass(row)}
      onClick={() => pickFile(folder.path)}
      onDoubleClick={() => void browse({ folder: folder.path })}
    >
      <FolderIcon className="size-3.5 shrink-0 opacity-60" />
      <span className="truncate">{baseName(folder.path)}</span>
      <span className="ml-auto text-xs opacity-60">
        {folder.count > 0 && folder.count.toLocaleString("en")}
      </span>
      {isRoot && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="opacity-0 group-hover/row:opacity-100"
          aria-label={`Take ${baseName(folder.path)} out of the library`}
          onClick={(event) => {
            event.stopPropagation()
            void removeRoot(folder.path)
          }}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}

function SampleRow({
  sample,
  stagedIn,
  onDevice,
  showFolder,
  ...row
}: RowProps & {
  sample: Sample
  stagedIn: number[] | undefined
  onDevice: number[]
  showFolder: boolean
}) {
  const bankNames = useStore((s) => s.bankNames)
  const bank = bankFor(sample.kind, bankNames)
  const isFull = useStore(
    (s) => row.active && bank !== null && freeIn(s.load, s.sounds, bank) === 0
  )

  return (
    <div
      className={rowClass(row)}
      draggable
      onClick={(event) => pickFile(sample.path, modeOf(event))}
      onDragStart={(event) => {
        const { files, listing } = useStore.getState()
        const samples = files.picked.has(sample.path)
          ? listing.files.filter((file) => files.picked.has(file.path))
          : [sample]
        startDrag(
          event,
          { type: "samples", samples },
          samples.length > 1
            ? count(samples.length, "sound")
            : baseName(sample.path)
        )
      }}
      onDragEnd={endDrag}
    >
      <span className="shrink-0 truncate has-[+*]:max-w-[70%]">
        {withoutExtension(baseName(sample.path))}
      </span>
      {sample.isLoop && (
        <RepeatIcon aria-label="Loop" className="size-3 shrink-0 opacity-50" />
      )}
      {showFolder && (
        <span className="min-w-0 truncate text-xs opacity-50">
          {baseName(parentOf(sample.path))}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {stagedIn && (
          <span
            className={cn("text-xs text-signal", row.active && "text-inherit")}
          >
            {stagedIn.map(slotLabel).join(", ")}
          </span>
        )}
        {!stagedIn && onDevice.length > 0 && (
          <span
            className={cn("text-xs opacity-60", row.active && "opacity-100")}
          >
            on KO II {onDevice.map(slotLabel).join(", ")}
          </span>
        )}
        {bank !== null && !stagedIn && (
          <Button
            size="xs"
            variant="ghost"
            className={cn(
              "opacity-0 transition-none group-hover/row:opacity-100",
              row.active &&
                "bg-signal text-signal-foreground opacity-100 hover:bg-signal/85 hover:text-signal-foreground",
              isFull && "bg-transparent text-inherit opacity-60"
            )}
            onClick={(event) => {
              event.stopPropagation()
              addToBank(bank, [sample])
            }}
          >
            {bank} {bankNames[bank]}
            {isFull && " is full"}
            {row.active && !isFull && (
              <CornerDownLeftIcon data-icon="inline-end" />
            )}
          </Button>
        )}
      </span>
    </div>
  )
}

function Rows() {
  const { folders, files } = useStore((s) => s.listing)
  const { cursor, picked } = useStore((s) => s.files)
  const focused = useStore((s) => s.pane === "library")
  const showFolder = useStore((s) => Boolean(s.query.trim() || s.kind))
  const staged = useStore((s) => s.load.staged)
  const sounds = useStore((s) => s.sounds)
  const scroller = useRef<HTMLDivElement>(null)

  const stagedIn = useMemo(() => {
    const slots = new Map<string, number[]>()
    for (const [slot, item] of Object.entries(staged))
      slots.set(item.path, [...(slots.get(item.path) ?? []), Number(slot)])
    return slots
  }, [staged])

  const total = folders.length + files.length
  const pathAt = (index: number) =>
    folders[index]?.path ?? files[index - folders.length]?.path
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: total,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    getItemKey: (index) => pathAt(index) ?? index,
  })

  useEffect(() => {
    if (cursor === null) return
    const inFolders = folders.findIndex((folder) => folder.path === cursor)
    const inFiles = files.findIndex((file) => file.path === cursor)
    const index = inFolders >= 0 ? inFolders : folders.length + inFiles
    if (inFolders >= 0 || inFiles >= 0) rows.scrollToIndex(index)
  }, [cursor, folders, files, rows])

  return (
    <div
      ref={scroller}
      role="listbox"
      aria-label="Library"
      aria-multiselectable
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
    >
      <div className="relative" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const path = pathAt(row.index)
          const state = {
            picked: picked.has(path),
            active: focused && cursor === path,
          }
          const folder = folders[row.index]
          return (
            <div
              key={row.key}
              role="option"
              aria-selected={state.picked}
              className="absolute inset-x-0 top-0"
              style={{
                height: ROW_HEIGHT,
                transform: `translateY(${row.start}px)`,
              }}
            >
              {folder ? (
                <FolderRow folder={folder} {...state} />
              ) : (
                <SampleRow
                  sample={files[row.index - folders.length]}
                  stagedIn={stagedIn.get(path)}
                  onDevice={slotsNamed(path, sounds.values())}
                  showFolder={showFolder}
                  {...state}
                />
              )}
            </div>
          )
        })}
      </div>
      {total > 0 && files.length === 20_000 && (
        <p className="p-3 text-center text-muted-foreground">
          Showing the first 20,000. Search to narrow it down.
        </p>
      )}
    </div>
  )
}

export function Library() {
  const scanning = useStore((s) => s.scanning)
  const soundCount = useStore((s) => s.soundCount)
  const isEmpty = useStore(
    (s) => s.listing.folders.length + s.listing.files.length === 0
  )

  return (
    <section
      aria-label="Library"
      className="flex min-h-0 flex-1 flex-col gap-2 bg-card pt-3"
    >
      <div className="flex flex-col gap-2 px-3">
        <Search />
        <Pins />
        <KindFilter />
      </div>
      <Crumbs />
      {scanning && soundCount === 0 ? (
        <Empty>
          <EmptyHeader>
            <Spinner />
            <EmptyTitle>Reading your samples</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : soundCount === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Where are your samples?</EmptyTitle>
            <EmptyDescription>
              Pick the main folder. Everything inside it is included, and
              nothing gets moved or changed.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => void addRoot()}>
              <FolderPlusIcon data-icon="inline-start" />
              Choose folder
            </Button>
          </EmptyContent>
        </Empty>
      ) : isEmpty ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing found</EmptyTitle>
            <EmptyDescription>
              Try fewer words, or go up a folder to search more of your library.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Rows />
      )}
    </section>
  )
}
