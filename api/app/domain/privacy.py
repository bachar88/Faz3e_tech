from typing import Final

PUBLIC_RADIUS_M: Final = 300
MAX_OFFSET_M: Final = 180
OFFICIAL_RADIUS_M: Final = 0


def round_distance_km(distance_m: float, step_km: float = 0.5) -> float:
    steps = round(distance_m / 1000 / step_km)
    return round(steps * step_km, 1)


def navigation_links(lon: float, lat: float) -> tuple[str, str]:
    google_maps = f"https://www.google.com/maps/dir/?api=1&destination={lat:.6f},{lon:.6f}"
    waze = f"https://waze.com/ul?ll={lat:.6f},{lon:.6f}&navigate=yes"
    return google_maps, waze
