import { PlayIcon, SquareIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { useShallow } from "zustand/react/shallow"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { Prepared } from "@/lib/api"
import { slotLabel } from "@/lib/banks"
import {
  baseName,
  count,
  formatBytes,
  formatRate,
  formatSeconds,
  withoutExtension,
} from "@/lib/format"
import { infoOf } from "@/lib/measure"
import { cn } from "@/lib/utils"
import {
  flip,
  hear,
  RATES,
  ratesFor,
  rename,
  subjectOf,
  togglePlaying,
  tune,
  tunedOf,
  useStore,
  type Heard,
  type Subject,
} from "@/store"

const WAVE_HEIGHT = 56

function Wave({ wave }: { wave: number[] | undefined }) {
  const playing = useStore((s) => s.playing)
  const head = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const draw = () => {
      if (head.current) head.current.style.left = `${playing.position() * 100}%`
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const bars = wave ?? []
  return (
    <div className="relative min-w-0 flex-1" style={{ height: WAVE_HEIGHT }}>
      <svg
        aria-hidden
        className="size-full"
        viewBox={`0 0 ${bars.length || 1} 2`}
        preserveAspectRatio="none"
      >
        <path
          className="fill-foreground"
          d={bars
            .map((peak, x) => {
              const half = Math.max(0.02, Math.min(1, peak))
              return `M${x} ${1 - half}h0.6v${half * 2}h-0.6z`
            })
            .join("")}
        />
      </svg>
      {playing && (
        <div ref={head} className="absolute inset-y-0 w-px bg-signal" />
      )}
    </div>
  )
}

function Title({ subject, info }: { subject: Subject; info?: Prepared }) {
  if (subject.type === "device")
    return (
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="text-muted-foreground">
          {slotLabel(subject.sound.slot)}
        </span>
        <span className="truncate text-base">{subject.sound.name}</span>
      </div>
    )
  if (subject.count > 1)
    return (
      <div className="text-base">{count(subject.count, "sound")} selected</div>
    )
  if (subject.type === "sample")
    return (
      <div className="truncate text-base">
        {withoutExtension(baseName(subject.sample.path))}
      </div>
    )
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground">{slotLabel(subject.slot)}</span>
      <Input
        // A fresh field for each sound, saved when you leave it.
        key={`${subject.slot}-${subject.item.path}-${info?.name}`}
        aria-label="Name on the KO II"
        className="h-7 w-56 border-transparent bg-transparent px-1.5 text-base hover:border-input md:text-base"
        defaultValue={subject.item.name ?? info?.name ?? ""}
        maxLength={16}
        spellCheck={false}
        onBlur={(event) => {
          const name = event.target.value.trim()
          if (name !== (subject.item.name ?? info?.name))
            rename(subject.slot, name)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape")
            event.currentTarget.blur()
        }}
      />
    </div>
  )
}

function Facts({ subject, info }: { subject: Subject; info?: Prepared }) {
  const failed = useStore((s) => {
    const tuned = tunedOf(subjectOf(s))
    return tuned ? s.failed[tuned.path] : undefined
  })
  if (failed) return <span className="text-foreground">{failed}</span>
  if (subject.type === "device") {
    const { bytes, channels, rate, projects } = subject.sound
    return [
      formatBytes(bytes),
      channels === 2 ? "stereo" : "mono",
      formatRate(rate),
      projects.length > 0 && `used in project ${projects.join(", ")}`,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  if (!info) return "measuring"
  if (info.tooLong) return "Longer than 40 seconds, so it can't be sent"
  const gain = Math.round(info.gainDb)
  return (
    <>
      {info.bytes < info.fullBytes * 0.97 && (
        <span className="line-through">{formatBytes(info.fullBytes)}</span>
      )}{" "}
      <span className="text-foreground">{formatBytes(info.bytes)}</span>
      {` · ${formatSeconds(info.seconds)}`}
      {gain !== 0 && ` · ${gain > 0 ? "+" : "−"}${Math.abs(gain)} dB`}
    </>
  )
}

function RatePicker({
  info,
  mixed,
}: {
  info: Prepared | undefined
  mixed: boolean
}) {
  const choices = info && !mixed ? ratesFor(info.sourceRate) : RATES
  const top = choices[choices.length - 1]
  const nearest = (rate: number) => choices.find((r) => r >= rate) ?? top
  const current = info && nearest(info.settings.rate)
  const suggested = info && !mixed ? nearest(info.suggested.rate) : null

  return (
    <ToggleGroup
      aria-label="Quality"
      spacing={1}
      value={current && !mixed ? [String(current)] : []}
      onValueChange={(value) => value[0] && tune({ rate: Number(value[0]) })}
    >
      {RATES.map((rate) => {
        const real = rate === top ? (info?.sourceRate ?? rate) : rate
        const size =
          info && !mixed
            ? (info.bytes * Math.min(real, top)) /
              Math.min(info.settings.rate, info.sourceRate)
            : null
        return (
          <ToggleGroupItem
            key={rate}
            value={String(rate)}
            disabled={!choices.includes(rate)}
            className="relative h-11 w-16 flex-col gap-0 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            <span>{rate === top ? "full" : formatRate(rate)}</span>
            <span className="text-xs opacity-60">
              {size && choices.includes(rate) ? formatBytes(size) : "–"}
            </span>
            {rate === suggested && (
              <span
                title="Suggested"
                className="absolute top-1.5 right-1.5 size-1 rounded-full bg-signal"
              />
            )}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}

const TUNING_HELP = {
  trim: "Cuts silence from the start and end",
  level: "Matches how loud sounds feel, without clipping",
}

function Tuning({ subject, info }: { subject: Subject; info?: Prepared }) {
  const tuned = tunedOf(subject)!
  const mixed = subject.count > 1 && !("rate" in tuned.tweaks)
  const changed = Object.keys(tuned.tweaks).length > 0
  const stereo = info?.settings.stereo ?? false

  return (
    <div className="flex h-11 items-center gap-5">
      <RatePicker info={info} mixed={mixed} />
      <ToggleGroup
        aria-label="Channels"
        spacing={1}
        value={info ? [stereo ? "stereo" : "mono"] : []}
        onValueChange={(value) =>
          value[0] && tune({ stereo: value[0] === "stereo" })
        }
      >
        {["mono", "stereo"].map((name) => (
          <ToggleGroupItem
            key={name}
            value={name}
            disabled={
              name === "stereo" && subject.count === 1 && !info?.sourceStereo
            }
            className="h-11 px-3.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {(["trim", "level"] as const).map((setting) => (
        <Label
          key={setting}
          title={TUNING_HELP[setting]}
          className="gap-2 font-light"
        >
          <Switch
            size="sm"
            checked={info?.settings[setting] ?? false}
            onCheckedChange={() => flip(setting)}
          />
          {setting}
        </Label>
      ))}
      {changed && (
        <Button variant="ghost" size="sm" onClick={() => tune(null)}>
          Reset
        </Button>
      )}
    </div>
  )
}

function Compare() {
  const heard = useStore((s) => s.heard)
  return (
    <ToggleGroup
      size="sm"
      spacing={0}
      aria-label="Listen to"
      className="rounded-full bg-muted"
      value={[heard]}
      onValueChange={(value) => value[0] && hear(value[0] as Heard)}
    >
      {(
        [
          ["original", "original"],
          ["loaded", "on the KO II"],
        ] as const
      ).map(([value, label]) => (
        <ToggleGroupItem
          key={value}
          value={value}
          className={cn(
            "rounded-full! px-3! text-muted-foreground",
            "aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          )}
        >
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

export function SoundPanel() {
  const subject = useStore(useShallow(subjectOf))
  const playing = useStore((s) => s.playing)
  const info = useStore((s) => {
    const tuned = tunedOf(subjectOf(s))
    return tuned ? infoOf(s.measured, tuned) : undefined
  })
  const deviceWave = useStore((s) =>
    subject?.type === "device" ? s.deviceWaves[subject.sound.crc] : undefined
  )

  return (
    <section
      aria-label="Selected sound"
      className="dark flex h-52 shrink-0 flex-col justify-between gap-3 rounded-3xl bg-background p-5 text-foreground"
    >
      {subject ? (
        <>
          <div className="flex h-7 items-center gap-4">
            <Title subject={subject} info={info} />
            <div className="ml-auto shrink-0 text-muted-foreground">
              <Facts subject={subject} info={info} />
            </div>
          </div>
          <div className="flex items-center gap-4">
            <Button
              size="icon-lg"
              className="rounded-full"
              aria-label={playing ? "Stop" : "Play"}
              onClick={togglePlaying}
            >
              {playing ? (
                <SquareIcon className="fill-current" />
              ) : (
                <PlayIcon className="fill-current" />
              )}
            </Button>
            <Wave
              wave={
                deviceWave ??
                (useStore.getState().heard === "original" && playing
                  ? playing.wave
                  : info?.wave)
              }
            />
            {subject.type !== "device" && <Compare />}
          </div>
          {subject.type === "device" ? (
            <div className="flex h-11 items-center text-muted-foreground">
              Already on the KO II.&nbsp;
              <Kbd>⌫</Kbd>&nbsp;marks it for removal.
            </div>
          ) : (
            <Tuning subject={subject} info={info} />
          )}
        </>
      ) : (
        <div className="m-auto flex flex-col items-center gap-3 text-muted-foreground">
          <p>Pick a sound to hear it, tune it and send it to a bank</p>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> browse
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>0</Kbd>–<Kbd>9</Kbd> add to a bank
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>⌘Z</Kbd> undo
            </span>
          </div>
        </div>
      )}
    </section>
  )
}
