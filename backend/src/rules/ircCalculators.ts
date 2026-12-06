/**
 * Deterministic Highway Engineering Physics & IRC Formula Calculators.
 * Zero LLM involvement — 100% auditable engineering math.
 */

export interface CulvertGeometry {
  cells: number;
  widthM: number;
  heightM: number;
}

/**
 * Parses culvert string such as "2 x 1.5 m x 1.5 m" or "1 x 2.0m x 2.0m".
 */
export function parseCulvertSize(raw: string): CulvertGeometry | null {
  const m = raw.match(/(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*m?\s*x\s*(\d+(?:\.\d+)?)\s*m?/i);
  if (!m) return null;
  const cells = Number(m[1]);
  const widthM = Number(m[2]);
  const heightM = Number(m[3]);
  if (!Number.isFinite(cells) || !Number.isFinite(widthM) || !Number.isFinite(heightM)) return null;
  if (cells <= 0 || widthM <= 0 || heightM <= 0) return null;
  return { cells, widthM, heightM };
}

/**
 * Rational Method (IRC:SP:13 / IRC:SP:42):
 * Q (m^3/s) = (C * I * A) / 3.6
 * where C = runoff coefficient, I = rainfall intensity (mm/hr), A = catchment area (sq km).
 */
export function computeRationalDischargeCumecs(
  runoffCoeff: number,
  rainfallIntensityMmHr: number,
  catchmentAreaSqKm: number
): number {
  return Number(((runoffCoeff * rainfallIntensityMmHr * catchmentAreaSqKm) / 3.6).toFixed(2));
}

/**
 * Manning's hydraulic capacity for rectangular RCC box culvert at 85% design flow depth (with freeboard):
 * Q_cap = N_cells * (1 / n) * A * R^(2/3) * S^(1/2)
 */
export function computeBoxCulvertCapacityCumecs(
  geom: CulvertGeometry,
  slopePercent = 0.5,
  manningsN = 0.015
): { capacityCumecs: number; flowDepthM: number; velocityMs: number } {
  const flowDepthM = geom.heightM * 0.85;
  const areaPerCell = geom.widthM * flowDepthM;
  const wettedPerimeter = geom.widthM + 2 * flowDepthM;
  const hydraulicRadius = areaPerCell / wettedPerimeter;
  const slope = Math.max(0.0005, slopePercent / 100);
  const velocity = (1 / manningsN) * Math.pow(hydraulicRadius, 2 / 3) * Math.sqrt(slope);
  const totalQ = geom.cells * areaPerCell * velocity;
  return {
    capacityCumecs: Number(totalQ.toFixed(2)),
    flowDepthM: Number(flowDepthM.toFixed(2)),
    velocityMs: Number(velocity.toFixed(2)),
  };
}

/**
 * IRC:73 / IRC:SP:84 Minimum Horizontal Curve Radius:
 * R_min = V^2 / (127 * (e_max + f))
 * where e_max = 0.07 (7%), f = 0.15 (side friction).
 */
export function computeMinCurveRadiusM(designSpeedKmph: number, eMax = 0.07, sideFriction = 0.15): number {
  return Number(((designSpeedKmph * designSpeedKmph) / (127 * (eMax + sideFriction))).toFixed(1));
}

/**
 * IRC:73 / IRC:SP:84 Stopping Sight Distance (level gradient):
 * SSD = 0.278 * V * t + V^2 / (254 * f)
 * where t = 2.5 s reaction time, f = 0.35 longitudinal friction.
 */
export function computeRequiredSsdM(designSpeedKmph: number, reactionSec = 2.5, longFriction = 0.35): number {
  const lagDist = 0.278 * designSpeedKmph * reactionSec;
  const brakingDist = (designSpeedKmph * designSpeedKmph) / (254 * longFriction);
  return Number((lagDist + brakingDist).toFixed(1));
}

/**
 * Expected pavement layer volume (cum):
 * V = Length (m) * Width (m) * Thickness (m)
 */
export function computeExpectedLayerVolumeCum(
  projectLengthKm: number,
  carriagewayWidthM: number,
  thicknessMm: number
): number {
  return Number((projectLengthKm * 1000 * carriagewayWidthM * (thicknessMm / 1000)).toFixed(1));
}
