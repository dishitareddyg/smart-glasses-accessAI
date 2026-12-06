import type { Vec2 } from "../types";

/**
 * Mirror of server/app/mapping.py.  Image right is world
 * (cos h, -sin h), image up is (sin h, cos h), h = north_deg.
 */
export interface Calibration {
  origin_px: Vec2;
  scale_m_per_px: number;
  north_deg: number;
}

export function imageToWorld(
  u: number,
  v: number,
  calibration: Calibration,
): Vec2 {
  const scale = Number(calibration.scale_m_per_px) || 0;
  const heading = ((Number(calibration.north_deg) || 0) * Math.PI) / 180;
  const du = (u - calibration.origin_px[0]) * scale;
  const dv = (v - calibration.origin_px[1]) * scale;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return [du * cos - dv * sin, -du * sin - dv * cos];
}

export function worldToImage(
  x: number,
  y: number,
  calibration: Calibration,
): Vec2 {
  const scale = Number(calibration.scale_m_per_px) || 0;
  const origin = calibration.origin_px;
  if (scale <= 1e-9) return [origin[0], origin[1]];
  const heading = ((Number(calibration.north_deg) || 0) * Math.PI) / 180;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const du = x * cos - y * sin;
  const dv = -x * sin - y * cos;
  return [origin[0] + du / scale, origin[1] + dv / scale];
}

export function pixelDistance(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function worldDistance(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function polygonCentroid(points: Vec2[]): Vec2 {
  const count = points.length;
  if (count === 0) return [0, 0];
  if (count < 3) {
    return [
      points.reduce((sum, point) => sum + point[0], 0) / count,
      points.reduce((sum, point) => sum + point[1], 0) / count,
    ];
  }
  let crossSum = 0;
  let cx = 0;
  let cy = 0;
  for (let index = 0; index < count; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[(index + 1) % count];
    const cross = x0 * y1 - x1 * y0;
    crossSum += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(crossSum) <= 1e-9) {
    return [
      points.reduce((sum, point) => sum + point[0], 0) / count,
      points.reduce((sum, point) => sum + point[1], 0) / count,
    ];
  }
  return [cx / (3 * crossSum), cy / (3 * crossSum)];
}

export function polygonRadius(points: Vec2[], center: Vec2): number {
  return points.reduce(
    (max, point) => Math.max(max, Math.hypot(point[0] - center[0], point[1] - center[1])),
    0,
  );
}

export function floorName(floorNumber: number): string {
  if (floorNumber === 0) return "G";
  if (floorNumber === 1) return "1";
  if (floorNumber === 2) return "2";
  if (floorNumber === 3) return "3";
  if (floorNumber === 4) return "4";
  return String(floorNumber);
}
