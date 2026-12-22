/** The index of the track under the playhead, updated while playing. */
import { useEffect, useState } from 'react';
import type { Project } from '../../../shared/api';
import type { Player } from './player';

export function trackIndexAt(project: Project, sample: number): number {
  let i = 0;
  project.markers.forEach((m, k) => {
    if (m.sample <= sample) i = k;
  });
  return i;
}

export function useTrackAt(project: Project, player: Player): number {
  const [track, setTrack] = useState(() => trackIndexAt(project, player.position));
  // setTrack with an unchanged index does not re-render, so following every frame is cheap.
  useEffect(() => player.onFrame((pos) => setTrack(trackIndexAt(project, pos))), [project, player]);
  return track;
}
