import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatChainageKm,
  normalizeUnitValue,
  parseChainageKm,
  parseIndianNumber,
} from '../src/extraction/normalizer.js';
import { classifyDocument } from '../src/ingestion/classifier.js';
import {
  computeBoxCulvertCapacityCumecs,
  computeExpectedLayerVolumeCum,
  computeMinCurveRadiusM,
  computeRationalDischargeCumecs,
  computeRequiredSsdM,
  parseCulvertSize,
} from '../src/rules/ircCalculators.js';

test('Chainage and Indian numbering normalization', () => {
  assert.equal(parseChainageKm('km 12+500'), 12.5);
  assert.equal(parseChainageKm('Ch. 54+450'), 54.45);
  assert.equal(formatChainageKm(12.5), 'km 12+500');
  assert.equal(parseIndianNumber('1,24,500.50'), 124500.5);
  assert.deepEqual(normalizeUnitValue(10, 'cm', 'mm'), { value: 100, unit: 'mm' });
  assert.deepEqual(normalizeUnitValue(500, 'lakh', 'INR Crore'), { value: 5, unit: 'INR Crore' });
});

test('IRC deterministic physics calculators', () => {
  // Rational formula Q = (0.65 * 85 * 12.4) / 3.6 = 190.31
  const q = computeRationalDischargeCumecs(0.65, 85, 12.4);
  assert.ok(Math.abs(q - 190.31) < 0.05);

  // Manning's culvert check for 2 x 1.2m x 1.2m
  const geom = parseCulvertSize('2 x 1.2 m x 1.2 m');
  assert.deepEqual(geom, { cells: 2, widthM: 1.2, heightM: 1.2 });
  const cap = computeBoxCulvertCapacityCumecs(geom!, 0.5);
  assert.ok(cap.capacityCumecs > 4 && cap.capacityCumecs < 10);

  // Horizontal curve radius for 100 km/h
  assert.equal(computeMinCurveRadiusM(100), 357.9);
  assert.equal(computeRequiredSsdM(100), 182);

  // Pavement volumetric calculation
  assert.equal(computeExpectedLayerVolumeCum(41.2, 14.0, 100), 57680);
});

test('Document classifier identifies NHAI volumes accurately', () => {
  const res = classifyDocument(
    '03_Hydrology_and_Drainage_Report.pdf',
    'Catchment area: 12.4 sq km. Rational method design discharge for box culvert.'
  );
  assert.equal(res.documentType, 'drainage_report');
  assert.ok(res.confidence >= 0.75);
  assert.equal(res.needsReview, false);
});
