import { useMemo } from "react"
import { useShallow } from "zustand/react/shallow"

import { totals, useStore, type TotalParts } from "@/store"

/** What the load adds, removes and needs. Recounted only when that can change. */
export function useTotals() {
  const parts = useStore(
    useShallow((s): TotalParts => ({
      load: s.load,
      sounds: s.sounds,
      measured: s.measured,
      failed: s.failed,
      device: s.device,
      bytesPerSecond: s.bytesPerSecond,
    }))
  )
  return useMemo(() => totals(parts), [parts])
}
