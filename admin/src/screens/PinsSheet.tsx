import { useCallback } from 'react'
import { Link, useNavigate } from 'react-router'

import { needLabel, useMeta } from '../api/requests'
import { MapSheet } from '../components/MapSheet'
import { PinGlyph } from '../components/PinGlyph'
import { CATEGORY_LABEL } from '../lib/catalog'
import { formatCount } from '../lib/format'
import { useMapControls } from './mapControls'

const SHOWN = 100

export default function PinsSheet() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const { pins } = useMapControls()
  const meta = useMeta()
  const sorted = [...pins]
    .sort((a, b) => b.urgency - a.urgency || b.created_at.localeCompare(a.created_at))
    .slice(0, SHOWN)
  const urgency = (level: number) => meta.data?.urgency.find((entry) => entry.level === level)?.label

  return (
    <MapSheet title="Pins in view" onClose={close}>
      <p className="text-sm text-ink-2" aria-live="polite">
        {pins.length === 0
          ? 'No pins in this part of the map. Move the map, or post a request.'
          : pins.length > SHOWN
            ? `The ${SHOWN} most urgent of ${formatCount(pins.length)} pins in view. Zoom in to narrow the list.`
            : `${formatCount(pins.length)} ${pins.length === 1 ? 'pin' : 'pins'} in view, most urgent first.`}
      </p>
      {sorted.length > 0 && (
        <ol className="mt-3 border-t border-rule">
          {sorted.map((pin) => (
            <li key={pin.id}>
              <Link
                to={`/r/${pin.id}`}
                className="flex items-start gap-3 border-b border-rule py-3 hover:bg-limewash"
              >
                <PinGlyph
                  category={pin.category}
                  need={pin.need}
                  urgency={pin.urgency}
                  taken={pin.status === 'accepted'}
                  official={pin.is_official}
                  className="mt-0.5 h-8 w-6 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-base text-ink">{pin.title}</span>
                  <span className="block text-sm text-ink-2">
                    {CATEGORY_LABEL[pin.category]}, {needLabel(meta.data, pin)}
                    {urgency(pin.urgency) ? `, ${urgency(pin.urgency)?.toLowerCase()}` : ''}
                    {pin.status === 'accepted' ? ', taken' : ''}
                    {pin.org_name ? `, posted by ${pin.org_name}` : ''}
                    {pin.area_label ? `. ${pin.area_label}` : ''}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </MapSheet>
  )
}
