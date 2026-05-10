type AudioControlsProps = {
  volume: number;
  isMuted: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  className?: string;
};

export default function AudioControls({
  volume,
  isMuted,
  onVolumeChange,
  onToggleMute,
  className = '',
}: AudioControlsProps) {
  return (
    <div className={`hud-panel hud-panel--cyan menu-audio-panel p-4 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="hud-label">Audio Command</div>
          <div className="mt-1 text-sm font-semibold uppercase tracking-[0.2em] text-white/90">
            {isMuted ? 'Muted' : `${Math.round(volume * 100)}% output`}
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          className="menu-pixel-button menu-pixel-button--secondary menu-audio-toggle"
        >
          {isMuted ? 'Unmute' : 'Mute'}
        </button>
      </div>

      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={volume}
        onChange={(event) => onVolumeChange(Number(event.target.value))}
        className="audio-slider mt-4 h-2 w-full cursor-pointer"
        aria-label="Volume"
      />
    </div>
  );
}
