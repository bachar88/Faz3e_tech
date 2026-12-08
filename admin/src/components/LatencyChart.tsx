import 'uplot/dist/uPlot.min.css'

import { useEffect, useEffectEvent, useRef } from 'react'
import uPlot from 'uplot'

import type { LatencySeries } from '../api/admin'
import { formatClock } from '../lib/format'
import { color } from '../lib/tokens'

const HEIGHT = 220
const FONT = '12px "IBM Plex Sans Variable", "IBM Plex Sans Arabic", sans-serif'

function toData(series: LatencySeries): uPlot.AlignedData {
  const at = series.points.map((point) => Date.parse(point.at) / 1000)
  const p50 = series.points.map((point) => point.p50_ms)
  const p95 = series.points.map((point) => point.p95_ms)
  return [at, p50, p95]
}

function timeTicks(_u: uPlot, ticks: number[]): string[] {
  return ticks.map((tick) => {
    const at = new Date(tick * 1000)
    const seconds = at.getSeconds()
    return seconds === 0 ? formatClock(at.toISOString()) : `:${String(seconds).padStart(2, '0')}`
  })
}

function budgetPlugin(budgetMs: number | null): uPlot.Plugin {
  return {
    hooks: {
      draw: (u) => {
        if (budgetMs === null) return
        const y = u.valToPos(budgetMs, 'y', true)
        if (y < u.bbox.top || y > u.bbox.top + u.bbox.height) return
        const ctx = u.ctx
        ctx.save()
        ctx.strokeStyle = color.ink
        ctx.lineWidth = 1 * uPlot.pxRatio
        ctx.setLineDash([4 * uPlot.pxRatio, 4 * uPlot.pxRatio])
        ctx.beginPath()
        ctx.moveTo(u.bbox.left, y)
        ctx.lineTo(u.bbox.left + u.bbox.width, y)
        ctx.stroke()
        ctx.restore()
      },
    },
  }
}

export function LatencyChart({ series, budgetMs }: { series: LatencySeries; budgetMs: number | null }) {
  const holder = useRef<HTMLDivElement>(null)
  const chart = useRef<uPlot | null>(null)
  const currentData = useEffectEvent(() => toData(series))

  useEffect(() => {
    const target = holder.current
    if (!target) return
    const options: uPlot.Options = {
      width: target.clientWidth,
      height: HEIGHT,
      legend: { show: false },
      cursor: { drag: { x: false, y: false }, points: { size: 6 } },
      plugins: [budgetPlugin(budgetMs)],
      scales: {
        x: { time: true },
        y: { range: (_u, _min, max) => [0, Math.max(1, Math.max(max ?? 0, budgetMs ?? 0) * 1.15)] },
      },
      series: [
        {},
        { label: 'p50', stroke: color.ink2, width: 1.5, spanGaps: false },
        { label: 'p95', stroke: color.ink, width: 2, spanGaps: false },
      ],
      axes: [
        { stroke: color.ink2, font: FONT, grid: { show: false }, ticks: { stroke: color.rule }, values: timeTicks },
        {
          stroke: color.ink2,
          font: FONT,
          size: 56,
          values: (_, ticks) => ticks.map((tick) => `${tick} ms`),
          grid: { stroke: color.rule, width: 1 },
          ticks: { show: false },
        },
      ],
    }
    const plot = new uPlot(options, currentData(), target)
    chart.current = plot
    const resize = new ResizeObserver(() => plot.setSize({ width: target.clientWidth, height: HEIGHT }))
    resize.observe(target)
    return () => {
      resize.disconnect()
      plot.destroy()
      chart.current = null
    }
  }, [budgetMs])

  useEffect(() => {
    chart.current?.setData(toData(series))
  }, [series])

  return <div ref={holder} aria-hidden="true" className="w-full" style={{ height: HEIGHT }} />
}
