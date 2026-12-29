import { CheckIcon, TriangleAlertIcon, UsbIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { useTotals } from "@/hooks/use-totals"
import type { Report, SyncProgress } from "@/lib/api"
import { slotLabel } from "@/lib/banks"
import { count, formatBytes, formatWait } from "@/lib/format"
import {
  chooseBackupFolder,
  closeSync,
  connect,
  loadBackup,
  MAX_BACKUP_DAYS,
  removeSlots,
  send,
  stopSync,
  useStore,
} from "@/store"

function Review() {
  const totals = useTotals()
  const live = useStore((s) => s.device?.live ?? false)
  const status = useStore((s) => s.status)
  const connecting = useStore((s) => s.connecting)
  const backup = useStore((s) => s.backup)
  const loadName = useStore(
    (s) =>
      s.shelf.find((item) => item.id === s.activeLoadId)?.name ?? "this load"
  )
  const { adding, replacing, removing, broken, usedByProjects } = totals
  const backupIsOld = !backup || backup.ageDays > MAX_BACKUP_DAYS

  const summary = [
    adding.length > 0 &&
      `adds ${count(adding.length, "sound")} (${formatBytes(totals.addBytes)})`,
    replacing.length > 0 && `replaces ${replacing.length}`,
    removing.length > 0 && `removes ${removing.length}`,
  ].filter(Boolean)

  const blocked =
    backupIsOld ||
    broken.length > 0 ||
    !totals.fits ||
    totals.measuring > 0 ||
    totals.changes === 0

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Send {loadName}?</AlertDialogTitle>
        <AlertDialogDescription>
          {summary.length > 0
            ? `It ${summary.join(", ")}, and takes ${formatWait(totals.seconds)}. Keep the KO II plugged in and switched on.`
            : "There's nothing left to send."}
        </AlertDialogDescription>
      </AlertDialogHeader>

      {backupIsOld && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Make a backup in PatchStudio first</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            {backup
              ? `Your newest one is ${backup.ageDays} days old. It's your way back if anything goes wrong.`
              : "I couldn't find one. It's your way back if anything goes wrong."}
            <span className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadBackup()}
              >
                Check again
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void chooseBackupFolder()}
              >
                Choose folder
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      )}
      {!totals.fits && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>It doesn't fit yet</AlertTitle>
          <AlertDescription>
            Lower the quality of a few sounds, or use "free up space" to remove
            some.
          </AlertDescription>
        </Alert>
      )}
      {broken.length > 0 && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>{count(broken.length, "sound")} can't be sent</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            {`The file is unreadable, or longer than 40 seconds: ${broken.map(slotLabel).join(", ")}`}
            <Button
              size="sm"
              variant="outline"
              onClick={() => removeSlots(broken)}
            >
              Leave {broken.length === 1 ? "it" : "them"} out
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {usedByProjects.length > 0 && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>
            {count(usedByProjects.length, "sound")} you're changing{" "}
            {usedByProjects.length === 1 ? "is" : "are"} used in projects
          </AlertTitle>
          <AlertDescription>
            <ul className="flex max-h-32 flex-col overflow-y-auto">
              {usedByProjects.map((sound) => (
                <li key={sound.slot}>
                  {slotLabel(sound.slot)} {sound.name}, project{" "}
                  {sound.projects.join(", ")}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <AlertDialogFooter>
        <Button variant="outline" onClick={closeSync}>
          Not yet
        </Button>
        {live ? (
          <Button disabled={blocked} onClick={() => void send()}>
            {totals.measuring > 0 && <Spinner data-icon="inline-start" />}
            Send
          </Button>
        ) : (
          <Button
            disabled={!status.pluggedIn || status.needsRestart || connecting}
            onClick={() => void connect()}
          >
            {connecting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <UsbIcon data-icon="inline-start" />
            )}
            {status.needsRestart
              ? "Turn the KO II off and on"
              : status.pluggedIn
                ? "Connect KO II"
                : "Plug in the KO II"}
          </Button>
        )}
      </AlertDialogFooter>
    </>
  )
}

const STAGES: Record<SyncProgress["stage"], string> = {
  checking: "Checking the KO II",
  copying: "Keeping a copy of",
  removing: "Removing",
  sending: "Sending",
}

function Running({
  progress,
  stopping,
}: {
  progress: SyncProgress | null
  stopping: boolean
}) {
  const slot = progress?.slot ?? null
  const name = useStore((s) => {
    if (slot === null) return ""
    const item = s.load.staged[slot]
    const sending = progress?.stage === "sending" && item
    return sending
      ? (item.name ?? s.measured[item.path]?.name ?? "")
      : (s.sounds.get(slot)?.name ?? "")
  })
  const speed = useStore((s) => s.bytesPerSecond)
  const { sent = 0, total = 0 } = progress ?? {}

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {stopping ? "Stopping after this sound" : "Sending your load"}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {progress
            ? `${STAGES[progress.stage]} ${slot === null ? "" : `${slotLabel(slot)} ${name}`}`
            : "Getting ready"}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div className="flex flex-col gap-2">
        <Progress value={total ? (sent / total) * 100 : null} />
        <div className="flex justify-between text-muted-foreground">
          <span>
            {formatBytes(sent)} of {formatBytes(total)}
          </span>
          <span>{formatWait((total - sent) / speed)} left</span>
        </div>
      </div>
      <AlertDialogFooter>
        <Button variant="outline" disabled={stopping} onClick={stopSync}>
          Stop after this sound
        </Button>
      </AlertDialogFooter>
    </>
  )
}

function Done({ report }: { report: Report }) {
  const { added, removed, cancelled, problem } = report
  const left = useTotals().changes
  const did = [
    added.length > 0 && `${count(added.length, "sound")} added and checked`,
    removed.length > 0 && `${removed.length} removed`,
  ]
    .filter(Boolean)
    .join(", ")

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="flex items-center gap-2">
          {!problem && !cancelled && <CheckIcon className="size-4" />}
          {problem ? "It stopped early" : cancelled ? "Stopped" : "All loaded"}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {did ? `${did}.` : "Nothing was changed."}
          {left > 0 && ` ${count(left, "change")} still waiting in your load.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {problem && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>What went wrong</AlertTitle>
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <AlertDialogFooter>
        <Button onClick={closeSync}>Done</Button>
      </AlertDialogFooter>
    </>
  )
}

export function SyncDialog() {
  const sync = useStore((s) => s.sync)
  return (
    <AlertDialog
      open={sync !== null}
      onOpenChange={(open) => {
        if (!open && sync?.phase !== "running") closeSync()
      }}
    >
      <AlertDialogContent className="sm:max-w-md!">
        {sync?.phase === "review" && <Review />}
        {sync?.phase === "running" && (
          <Running progress={sync.progress} stopping={sync.stopping} />
        )}
        {sync?.phase === "done" && <Done report={sync.report} />}
      </AlertDialogContent>
    </AlertDialog>
  )
}
