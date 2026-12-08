import { type Category, NEED_ICON, type Need, shade, type Urgency } from '../lib/catalog'
import { color } from '../lib/tokens'
import { BADGE, GLYPHS, PIN_HEAD, PIN_PATH, type Shape } from '../map/glyphs'

function ShapeEl({ shape, ink }: { shape: Shape; ink: string }) {
  const paint = {
    fill: shape.fill ? ink : 'none',
    stroke: shape.stroke ? ink : undefined,
    strokeWidth: shape.stroke,
  }
  if (shape.kind === 'circle') return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...paint} />
  if (shape.kind === 'rect')
    return <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.rx} {...paint} />
  return <path d={shape.d} {...paint} />
}

export function PinGlyph({
  category,
  need,
  urgency,
  taken = false,
  official = false,
  className,
}: {
  category: Category
  need: Need
  urgency: Urgency
  taken?: boolean
  official?: boolean
  className?: string
}) {
  const hue = shade(category, urgency)
  const ink = urgency === 1 ? color.glyphOnLight : taken ? hue : color.glyphOnDark
  const glyph = GLYPHS[NEED_ICON[need]]
  return (
    <svg aria-hidden="true" viewBox="-19 -45 38 47" className={className} strokeLinecap="round" strokeLinejoin="round">
      <path
        d={PIN_PATH}
        fill={taken ? color.paper : hue}
        stroke={taken ? hue : color.pinEdge}
        strokeWidth={taken ? 2 : 1.6}
      />
      <g transform={`translate(${PIN_HEAD.x} ${PIN_HEAD.y}) rotate(${glyph.rotate ?? 0})`}>
        {glyph.shapes.map((shape, index) => (
          <ShapeEl key={index} shape={shape} ink={ink} />
        ))}
      </g>
      {official && (
        <g transform={`translate(${BADGE.cx} ${BADGE.cy})`}>
          <circle r={BADGE.r + BADGE.ring / 2} fill={color.harbor} stroke={color.paper} strokeWidth={BADGE.ring} />
          <path d={BADGE.tick} fill="none" stroke={color.paper} strokeWidth={1.6} />
        </g>
      )}
    </svg>
  )
}
