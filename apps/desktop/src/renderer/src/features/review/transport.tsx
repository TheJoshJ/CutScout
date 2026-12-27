import { Maximize2, Minimize2, Pause, Play, Scissors, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Slider } from "@/components/ui/slider"
import { Tooltip } from "@/components/ui/tooltip"
import { formatTimestamp } from "@/lib/format"
import { lastStartedIndex, type Moment } from "./review-model"
import { useClock, type Player } from "./use-player"

const rates = [0.5, 0.75, 1, 1.25, 1.5, 2]

export function Transport({ player, moments, fullscreen, onStep, onClip, onFullscreen }: {
  player: Player
  moments: Moment[]
  fullscreen: boolean
  onStep: (direction: -1 | 1) => void
  /** Null while a clip is marked, and for a video that cannot be cut. */
  onClip: (() => void) | null
  onFullscreen: () => void
}): React.JSX.Element {
  return (
    <div className="flex h-11 items-center gap-1">
      <Tooltip label={player.playing ? "Pause" : "Play"} keys="Space">
        <Button size="icon" aria-label={player.playing ? "Pause" : "Play"} disabled={player.failed} onClick={player.toggle} className="rounded-full">{player.playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}</Button>
      </Tooltip>
      <Timecode player={player} />
      {moments.length > 0 && (
        <div className="ml-2 flex items-center gap-0.5">
          <Tooltip label="Previous match" keys="P"><Button variant="ghost" size="icon" aria-label="Previous match" onClick={() => onStep(-1)}><SkipBack /></Button></Tooltip>
          <MatchCount player={player} moments={moments} />
          <Tooltip label="Next match" keys="N"><Button variant="ghost" size="icon" aria-label="Next match" onClick={() => onStep(1)}><SkipForward /></Button></Tooltip>
        </div>
      )}
      <div className="ml-auto flex items-center gap-1">
        {onClip && <Tooltip label="Cut a clip here" keys="C"><Button variant="outline" onClick={onClip}><Scissors />Clip</Button></Tooltip>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" className="timecode w-12" disabled={player.failed} aria-label={`Speed ${player.rate}×`}>{player.rate}×</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="min-w-24">
            <DropdownMenuRadioGroup value={String(player.rate)} onValueChange={(value) => player.setRate(Number(value))}>
              {rates.map((rate) => <DropdownMenuRadioItem key={rate} value={String(rate)}>{rate}×</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover>
          <PopoverTrigger asChild><Button variant="ghost" size="icon" disabled={player.failed} aria-label="Volume">{player.muted ? <VolumeX /> : player.volume < 0.5 ? <Volume1 /> : <Volume2 />}</Button></PopoverTrigger>
          <PopoverContent className="flex w-52 items-center gap-2 p-2" aria-label="Volume">
            <Button variant="ghost" size="icon-sm" aria-label={player.muted ? "Unmute" : "Mute"} onClick={player.toggleMuted}>{player.muted ? <VolumeX /> : <Volume2 />}</Button>
            <Slider aria-label="Volume" value={[player.muted ? 0 : player.volume * 100]} onValueChange={([value]) => player.setVolume((value ?? 0) / 100)} className="mr-2" />
          </PopoverContent>
        </Popover>
        <Tooltip label={fullscreen ? "Leave full screen" : "Full screen"} keys="F"><Button variant="ghost" size="icon" aria-label={fullscreen ? "Leave full screen" : "Full screen"} onClick={onFullscreen}>{fullscreen ? <Minimize2 /> : <Maximize2 />}</Button></Tooltip>
      </div>
    </div>
  )
}

function Timecode({ player }: { player: Player }): React.JSX.Element {
  const text = useClock(player, formatTimestamp)
  return <span className="timecode ml-2 text-base">{text}<span className="text-muted-foreground"> / {formatTimestamp(player.durationMs)}</span></span>
}

function MatchCount({ player, moments }: { player: Player; moments: Moment[] }): React.JSX.Element {
  const index = useClock(player, (ms) => lastStartedIndex(moments, ms))
  return <span className="timecode min-w-20 text-center text-xs text-muted-foreground">{index < 0 ? `${moments.length} ${moments.length === 1 ? "match" : "matches"}` : `Match ${index + 1} of ${moments.length}`}</span>
}
