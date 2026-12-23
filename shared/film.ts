/** What the server and the window that draws an export say to each other. */
import type { Project } from './schema.ts'

export type Shoot = { project: Project; from: number; total: number; scale: number; W: number; H: number; transparent: boolean; /** Let the graphics card make the video, instead of sending back plain pictures. */ encode: boolean
  /** Single pictures at these moments instead of a video, always as RGBA. */
  times?: number[]
  /** The size the frames of each video layer arrive in. */
  videos: Record<string, { width: number; height: number }> }
/** After `begin`, every binary message is one frame: a finished piece of H.264, or RGBA pixels. */
export type FromWindow = { begin: 'h264' | 'rgba'; card: string } | { end: true } | { error: string; /** A plugin is to blame, so drawing it another way wouldn't help. */ plugin?: boolean }
/** How many frames have been taken in, so the window never runs far ahead. */
export type ToWindow = { shoot: Shoot } | { taken: number }
