import { useSyncExternalStore } from 'react'
import { previewFrames } from '../../lib/previewFrames'

export function PreviewCacheStrip({ fps, xOf }: { fps: number; xOf: (time: number) => number }) {
  const frames = useSyncExternalStore(previewFrames.subscribe, previewFrames.get)
  const ranges: [number, number][] = []
  for (const frame of frames) {
    const last = ranges.at(-1)
    if (last && last[1] === frame) last[1]++
    else ranges.push([frame, frame + 1])
  }
  return <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px]" data-preview-cache>
    {ranges.map(([a, b]) => <div key={a} className="absolute h-full bg-emerald-400" data-cached-start={a} data-cached-end={b}
      style={{ left: xOf(a / fps), width: xOf(b / fps) - xOf(a / fps) }} />)}
  </div>
}
