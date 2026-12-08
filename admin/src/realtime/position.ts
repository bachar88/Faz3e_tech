import { useEffect } from 'react'

import { reportPosition } from '../api/helper'

const REFRESH_MS = 10 * 60_000
const CHECK_MS = 2 * 60_000
const MIN_MOVE_M = 200

function metresBetween(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const x = ((b.lon - a.lon) * Math.PI) / 180 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180)
  const y = ((b.lat - a.lat) * Math.PI) / 180
  return Math.hypot(x, y) * 6_371_000
}

export function usePositionReports(available: boolean): void {
  useEffect(() => {
    if (!available || !('geolocation' in navigator) || !navigator.permissions) return
    let last: { lon: number; lat: number; at: number } | null = null
    let timer: number | undefined
    let status: PermissionStatus | null = null
    let stopped = false

    const check = () => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const point = { lon: coords.longitude, lat: coords.latitude }
          const now = Date.now()
          if (last && now - last.at < REFRESH_MS && metresBetween(last, point) < MIN_MOVE_M) return
          last = { ...point, at: now }
          reportPosition(point.lon, point.lat).catch(() => {
            last = null
          })
        },
        () => {},
        { timeout: 30_000, maximumAge: 60_000 },
      )
    }
    const follow = () => {
      window.clearInterval(timer)
      timer = undefined
      if (stopped || status?.state !== 'granted') return
      check()
      timer = window.setInterval(check, CHECK_MS)
    }

    navigator.permissions.query({ name: 'geolocation' }).then(
      (permission) => {
        if (stopped) return
        status = permission
        status.addEventListener('change', follow)
        follow()
      },
      () => {},
    )
    return () => {
      stopped = true
      window.clearInterval(timer)
      status?.removeEventListener('change', follow)
    }
  }, [available])
}
