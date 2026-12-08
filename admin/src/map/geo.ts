const METRES_PER_DEGREE_LAT = 111_320

export function circleRing(lon: number, lat: number, radiusM: number, points = 64): [number, number][] {
  const dLat = radiusM / METRES_PER_DEGREE_LAT
  const dLon = radiusM / (METRES_PER_DEGREE_LAT * Math.cos((lat * Math.PI) / 180))
  const ring: [number, number][] = []
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2
    ring.push([lon + dLon * Math.sin(angle), lat + dLat * Math.cos(angle)])
  }
  ring.push(ring[0])
  return ring
}
