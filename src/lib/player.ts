const WAVE_COLUMNS = 160

let context: AudioContext | null = null
let source: AudioBufferSourceNode | null = null
let request = 0

export type Playback = {
  wave: number[]
  seconds: number
  /** 0 to 1, for drawing the playhead. */
  position: () => number
}

/** Skipping quickly through a list only ever plays the last sound asked for. */
export async function play(
  fetchWav: () => Promise<ArrayBuffer>,
  onEnd: () => void
): Promise<Playback | null> {
  const mine = ++request
  halt()
  const wav = await fetchWav()
  if (mine !== request) return null
  context ??= new AudioContext({ latencyHint: "interactive" })
  if (context.state === "suspended") await context.resume()
  const buffer = await context.decodeAudioData(wav)
  if (mine !== request) return null

  const node = context.createBufferSource()
  node.buffer = buffer
  node.connect(context.destination)
  node.onended = () => {
    if (source === node) {
      source = null
      onEnd()
    }
  }
  node.start()
  source = node
  const { duration } = buffer
  const ctx = context
  const startedAt = ctx.currentTime
  return {
    wave: peaks(buffer),
    seconds: duration,
    position: () => Math.min(1, (ctx.currentTime - startedAt) / duration),
  }
}

export function stop() {
  request++
  halt()
}

function halt() {
  const node = source
  source = null
  node?.stop()
}

function peaks(buffer: AudioBuffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i)
  )
  return Array.from({ length: WAVE_COLUMNS }, (_, column) => {
    const start = Math.floor((column * buffer.length) / WAVE_COLUMNS)
    const end = Math.max(
      start + 1,
      Math.floor(((column + 1) * buffer.length) / WAVE_COLUMNS)
    )
    let peak = 0
    for (const data of channels)
      for (let i = start; i < end && i < data.length; i++)
        peak = Math.max(peak, Math.abs(data[i]))
    return peak
  })
}
