/** Links from a project to music catalogues. No Node imports (the UI uses it). */

/** A track linked to a MusicBrainz recording (the user confirmed it). */
export interface RecordingLink {
  source: 'musicbrainz';
  /** MusicBrainz recording id. */
  id: string;
  title: string;
  artist: string;
  /** Whether MusicBrainz lists it as a live recording. */
  live: boolean;
  /** A release it appears on, for display. */
  release?: string;
  /** First release date (YYYY, YYYY-MM or YYYY-MM-DD). */
  date?: string;
}

/** The concert a recording was linked to on setlist.fm. */
export interface SetlistRef {
  source: 'setlist.fm';
  id: string;
  url: string;
  artist: string;
  /** YYYY-MM-DD. */
  date: string;
  venue: string;
  city: string;
  country: string;
  tour?: string;
}

export interface SetlistSong {
  name: string;
  /** The set it was played in: "Set 1", "Encore"… */
  set: string;
  /** Played from tape (an intro or outro), not live. */
  tape?: boolean;
  /** The original artist when it is a cover. */
  cover?: string;
  info?: string;
}

export interface Setlist {
  ref: SetlistRef;
  songs: SetlistSong[];
}

/** What the setlist matching proposes for one track. */
export interface SetlistMatch {
  trackId: string;
  /** Index into the setlist's songs, or null for no song (talk, or a song not in the setlist). */
  song: number | null;
  title: string | null;
  /**
   * Why: "title" (the track's title matches), "lyrics" (the song's name is sung in it), or
   * "order" (no evidence of its own: it sits between matched songs, in setlist order).
   */
  basis: 'title' | 'lyrics' | 'order' | null;
  /** 0–1 for title/lyrics matches. */
  score: number;
}
