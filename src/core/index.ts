/** Public API of the core module. No UI imports anywhere under src/core. */
export * from './project.js';
export * from './snap.js';
export * from './exportPlan.js';
export * from './exporter.js';
export * from './verify.js';
export * from './open.js';
export * from './fade.js';
export * from './paths.js';
export { readWavInfo, readFrames, streamFrames, getSample, type WavInfo } from './wav.js';
export { probe, decodeToCache, ffmpegPath, ffprobePath, type BitDepth, type ProbeInfo } from './ffmpeg.js';
export { readItunesTags, hasGaplessFlag, type ItunesTag } from './mp4.js';
export { parseTime, formatTime } from './time.js';
export * from './split.js';
