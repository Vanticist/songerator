const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['M', 'Split at the playhead'],
  ['Shift+M', 'Split at the mouse pointer'],
  ['↑ / ↓', 'Jump to the previous / next split'],
  ['Drag the ruler', 'Scrub (hear the audio as you drag)'],
  ['Tab / Shift+Tab', 'Next / previous marker or suggestion'],
  ['← →', 'Nudge selected marker 10 ms'],
  ['Shift+← →', 'Nudge 1 ms'],
  ['Backspace / Delete', 'Delete selected marker'],
  ['P', 'Preview boundary (3 s either side)'],
  ['Enter', 'Rename selected track'],
  ['X', 'Toggle skip (excluded) on selected track'],
  ['+ / −', 'Zoom in / out'],
  ['0', 'Show the whole recording'],
  ['J / K / L', 'Back 5 s / pause / forward 5 s'],
  ['Home / End', 'Go to start / end'],
  ['[ / ]', 'Slower / faster'],
  ['Shift+S', 'Toggle snap to zero crossing'],
  ['1', 'Listen: this beat is the "one" of a bar (fixes where bars start)'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['Ctrl+O / Ctrl+S', 'Open / save'],
  ['Ctrl+L', 'Open a YouTube or web link (or just paste one)'],
  ['Ctrl+Shift+L', 'Lyrics: transcribe, guess titles'],
  ['Ctrl+J', 'Jam: chords and beats to play along'],
  ['Ctrl+T', 'Stems: mute or solo vocals, drums, bass, guitar, keys'],
  ['Ctrl+K', 'Catalogue: setlist.fm and MusicBrainz'],
  ['Ctrl+E', 'Export album'],
  ['Ctrl+G', 'Suggest splits from silences'],
  ['A / R', 'Accept / reject selected suggestion'],
  ['Shift+A', 'Accept all suggestions'],
  ['Ctrl+I', 'Import / export markers (tracklist, CUE, Audacity)'],
  ['Ctrl+wheel', 'Zoom at the mouse'],
  ['Esc', 'Deselect'],
];

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div className="w-[440px] rounded-lg bg-raised p-5 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-3 text-base text-gray-100">Keyboard shortcuts</div>
        <table className="w-full text-sm">
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k}>
                <td className="py-0.5 pr-4 font-mono text-xs text-amber-300">{k}</td>
                <td className="py-0.5 text-gray-300">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
