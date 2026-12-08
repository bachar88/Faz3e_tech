import { type Category, type Icon, shade, type Urgency } from '../lib/catalog'
import { color } from '../lib/tokens'
import { BADGE, GLYPHS, PIN_HEAD, PIN_PATH, type Shape } from './glyphs'

export type PinVariant = {
  icon: Icon
  category: Category
  urgency: Urgency
  taken: boolean
  official: boolean
}

const PREFIX = 'pin'

export function pinImageId(v: PinVariant): string {
  return [PREFIX, v.icon, v.category, v.urgency, v.taken ? 'taken' : 'open', v.official ? 'official' : 'plain'].join(':')
}

const ICONS = new Set<string>(Object.keys(GLYPHS))
const CATEGORY_IDS = new Set<string>(['transport', 'medical', 'essentials', 'energy'])

export function parsePinImageId(id: string): PinVariant | null {
  const [prefix, icon, category, urgency, state, badge] = id.split(':')
  if (prefix !== PREFIX || !ICONS.has(icon) || !CATEGORY_IDS.has(category)) return null
  const level = Number(urgency)
  if (level !== 1 && level !== 2 && level !== 3) return null
  return {
    icon: icon as Icon,
    category: category as Category,
    urgency: level,
    taken: state === 'taken',
    official: badge === 'official',
  }
}

const BOX = { left: 19, top: 45, width: 38, height: 47 } as const
export const PIN_ICON_OFFSET: [number, number] = [0, BOX.height - BOX.top]

function paintShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  const path = new Path2D()
  if (shape.kind === 'circle') path.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2)
  else if (shape.kind === 'rect') path.roundRect(shape.x, shape.y, shape.w, shape.h, shape.rx)
  else path.addPath(new Path2D(shape.d))
  if (shape.fill) ctx.fill(path)
  if (shape.stroke) {
    ctx.lineWidth = shape.stroke
    ctx.stroke(path)
  }
}

export function drawPin(v: PinVariant, pixelRatio: number): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(BOX.width * pixelRatio)
  canvas.height = Math.ceil(BOX.height * pixelRatio)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2D canvas is not available')
  ctx.scale(pixelRatio, pixelRatio)
  ctx.translate(BOX.left, BOX.top)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  const hue = shade(v.category, v.urgency)
  const glyphColor = v.urgency === 1 ? color.glyphOnLight : v.taken ? hue : color.glyphOnDark

  const pin = new Path2D(PIN_PATH)
  ctx.fillStyle = v.taken ? color.paper : hue
  ctx.fill(pin)
  ctx.lineWidth = v.taken ? 2 : 1.6
  ctx.strokeStyle = v.taken ? hue : color.pinEdge
  ctx.stroke(pin)

  const glyph = GLYPHS[v.icon]
  ctx.save()
  ctx.translate(PIN_HEAD.x, PIN_HEAD.y)
  if (glyph.rotate) ctx.rotate((glyph.rotate * Math.PI) / 180)
  ctx.fillStyle = glyphColor
  ctx.strokeStyle = glyphColor
  for (const shape of glyph.shapes) paintShape(ctx, shape)
  ctx.restore()

  if (v.official) {
    ctx.save()
    ctx.translate(BADGE.cx, BADGE.cy)
    ctx.beginPath()
    ctx.arc(0, 0, BADGE.r + BADGE.ring / 2, 0, Math.PI * 2)
    ctx.fillStyle = color.harbor
    ctx.fill()
    ctx.lineWidth = BADGE.ring
    ctx.strokeStyle = color.paper
    ctx.stroke()
    ctx.lineWidth = 1.6
    ctx.stroke(new Path2D(BADGE.tick))
    ctx.restore()
  }

  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
