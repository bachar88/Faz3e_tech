import type { Icon } from '../lib/catalog'

export const PIN_PATH = 'M0,0 C-4,-8 -13,-13 -13,-25 A13,13 0 1 1 13,-25 C13,-13 4,-8 0,0 Z'
export const PIN_HEAD = { x: 0, y: -25, r: 13 } as const

type Paint = { fill?: true; stroke?: number }
export type Shape =
  | ({ kind: 'circle'; cx: number; cy: number; r: number } & Paint)
  | ({ kind: 'rect'; x: number; y: number; w: number; h: number; rx: number } & Paint)
  | ({ kind: 'path'; d: string } & Paint)

export type Glyph = { rotate?: number; shapes: readonly Shape[] }

export const GLYPHS: Record<Icon, Glyph> = {
  tire: {
    shapes: [
      { kind: 'circle', cx: 0, cy: 0, r: 7, stroke: 2.6 },
      { kind: 'circle', cx: 0, cy: 0, r: 2.2, fill: true },
    ],
  },
  wheel: {
    shapes: [
      { kind: 'circle', cx: -1, cy: 3, r: 4.6, stroke: 1.8 },
      { kind: 'circle', cx: -3, cy: -7.5, r: 1.8, fill: true },
      { kind: 'path', d: 'M-3,-4.5 V1 H3 L5,6', stroke: 1.8 },
    ],
  },
  pill: {
    rotate: -40,
    shapes: [
      { kind: 'rect', x: -8, y: -3.6, w: 16, h: 7.2, rx: 3.6, stroke: 1.8 },
      { kind: 'path', d: 'M-8,0 A3.6,3.6 0 0 1 -4.4,-3.6 H0 V3.6 H-4.4 A3.6,3.6 0 0 1 -8,0 Z', fill: true },
    ],
  },
  drop: {
    shapes: [{ kind: 'path', d: 'M0,-9 C3.5,-4 6,-1 6,2.5 A6,6 0 0 1 -6,2.5 C-6,-1 -3.5,-4 0,-9 Z', fill: true }],
  },
  bolt: {
    shapes: [{ kind: 'path', d: 'M1.5,-9 L-5,1 H-0.5 L-2,9 L5,-1.5 H0.5 Z', fill: true }],
  },
  bag: {
    shapes: [
      { kind: 'rect', x: -6, y: -3, w: 12, h: 10, rx: 1.5, fill: true },
      { kind: 'path', d: 'M-3,-3 V-5.5 A3,3 0 0 1 3,-5.5 V-3', stroke: 1.8 },
    ],
  },
  oxygen: {
    shapes: [
      { kind: 'path', d: 'M-4.5,8.5 V-1.5 A4.5,4.5 0 0 1 4.5,-1.5 V8.5 Z', fill: true },
      { kind: 'rect', x: -1.5, y: -8, w: 3, h: 3.2, rx: 0.6, fill: true },
      { kind: 'path', d: 'M-4.2,-8.4 H4.2', stroke: 1.8 },
    ],
  },
}

export const BADGE = { cx: 10.5, cy: -35.5, r: 6.5, ring: 2, tick: 'M-3,0.2 L-0.9,2.3 L3.1,-2' } as const
