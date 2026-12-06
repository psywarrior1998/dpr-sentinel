/**
 * Indian Highway DPR Unit, Numbering, and Chainage Normalization Utilities.
 * Handles Indian Lakh/Crore numbering, km+m chainage notation (e.g., km 12+500),
 * and canonical engineering unit conversion.
 */

export function parseIndianNumber(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[,₹\s]/g, '').trim();
  const match = cleaned.match(/^([+-]?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Parses Indian highway chainage strings into kilometres:
 * - "km 12+500" -> 12.5
 * - "Ch. 12+450" -> 12.45
 * - "12.500 km" -> 12.5
 * - "0+000" -> 0.0
 */
export function parseChainageKm(raw: string): number | null {
  if (!raw) return null;
  const plusMatch = raw.match(/(\d{1,4})\s*\+\s*(\d{1,3}(?:\.\d+)?)/);
  if (plusMatch) {
    const km = Number(plusMatch[1]);
    const meters = Number(plusMatch[2]);
    if (Number.isFinite(km) && Number.isFinite(meters)) {
      return Number((km + meters / 1000).toFixed(4));
    }
  }
  const numMatch = raw.match(/([+-]?\d+(?:\.\d+)?)/);
  if (numMatch) {
    const km = Number(numMatch[1]);
    return Number.isFinite(km) ? Number(km.toFixed(4)) : null;
  }
  return null;
}

export function formatChainageKm(km: number | null): string {
  if (km === null || !Number.isFinite(km)) return 'N/A';
  const wholeKm = Math.floor(km);
  const meters = Math.round((km - wholeKm) * 1000);
  if (meters === 1000) {
    return `km ${wholeKm + 1}+000`;
  }
  return `km ${wholeKm}+${String(meters).padStart(3, '0')}`;
}

export function extractChainageRange(text: string): { startKm: number | null; endKm: number | null } {
  const rangeMatch = text.match(
    /(?:km|ch\.?|chainage)?\s*(\d{1,4}\s*\+\s*\d{1,3})\s*(?:to|-|–|—)\s*(?:km|ch\.?)?\s*(\d{1,4}\s*\+\s*\d{1,3})/i
  );
  if (rangeMatch) {
    return {
      startKm: parseChainageKm(rangeMatch[1]),
      endKm: parseChainageKm(rangeMatch[2]),
    };
  }
  const singleMatch = text.match(/(?:km|ch\.?|at)\s*(\d{1,4}\s*\+\s*\d{1,3})/i);
  if (singleMatch) {
    const pt = parseChainageKm(singleMatch[1]);
    return { startKm: pt, endKm: pt };
  }
  return { startKm: null, endKm: null };
}

export function normalizeUnitValue(
  value: number,
  rawUnit: string | null,
  targetUnit: string
): { value: number; unit: string } {
  const u = (rawUnit ?? '').toLowerCase().trim();
  const t = targetUnit.toLowerCase().trim();

  if (t === 'mm') {
    if (u === 'cm') return { value: value * 10, unit: 'mm' };
    if (u === 'm' || u === 'meter' || u === 'metre') return { value: value * 1000, unit: 'mm' };
    return { value, unit: 'mm' };
  }
  if (t === 'm') {
    if (u === 'mm') return { value: value / 1000, unit: 'm' };
    if (u === 'cm') return { value: value / 100, unit: 'm' };
    if (u === 'km' || u === 'kilometre' || u === 'kilometer') return { value: value * 1000, unit: 'm' };
    return { value, unit: 'm' };
  }
  if (t === 'km') {
    if (u === 'm' || u === 'meter' || u === 'metre') return { value: value / 1000, unit: 'km' };
    return { value, unit: 'km' };
  }
  if (t === 'inr crore') {
    if (u.includes('lakh') || u.includes('lac')) return { value: Number((value / 100).toFixed(4)), unit: 'INR Crore' };
    if (u === 'inr' || u === 'rs') return { value: Number((value / 1e7).toFixed(4)), unit: 'INR Crore' };
    return { value, unit: 'INR Crore' };
  }
  if (t === 'sq km') {
    if (u === 'ha' || u === 'hectare' || u === 'hectares') return { value: value / 100, unit: 'sq km' };
    return { value, unit: 'sq km' };
  }
  return { value, unit: targetUnit };
}

export function cleanPdfText(raw: string): string {
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\r\n/g, '\n')
    .trim();
}
