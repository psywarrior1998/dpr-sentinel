import crypto from 'node:crypto';
import type {
  BOQItem,
  DocumentRecord,
  ExtractedParameter,
  ExtractionMethod,
  PageRecord,
  TextLine,
} from '../types/domain.js';
import {
  extractChainageRange,
  normalizeUnitValue,
  parseChainageKm,
  parseIndianNumber,
} from './normalizer.js';

interface PatternRule {
  parameterKey: string;
  category: string;
  regex: RegExp;
  valueType: 'number' | 'string';
  expectedUnit: string | null;
  minPlausible?: number;
  maxPlausible?: number;
}

const LINE_PATTERNS: PatternRule[] = [
  // Project Identity
  {
    parameterKey: 'nh_number',
    category: 'identity',
    regex: /(?:national\s+highway|nh\s*no\.?|highway\s*id)\s*[:\-|]?\s*(NH[-\s]?\d+[A-Z]?)/i,
    valueType: 'string',
    expectedUnit: null,
  },
  {
    parameterKey: 'project_length_km',
    category: 'identity',
    regex: /(?:total\s+project\s+length|design\s+length|project\s+length|net\s+length|road\s+length)\s*[:\-|]?\s*(?<!\d)(\d+(?:\.\d+)?)\s*(km|m)\b/i,
    valueType: 'number',
    expectedUnit: 'km',
    minPlausible: 0.1,
    maxPlausible: 1500,
  },
  {
    parameterKey: 'number_of_lanes',
    category: 'identity',
    regex: /(?:configuration|number\s+of\s+lanes|laning\s+configuration|proposed\s+cross[\s-]*section|upgradation\s+of\s+existing\s+\d+[\s-]*lane\s+to)\s*[:\-|]?\s*(\d+)\s*[-\s]*lane/i,
    valueType: 'number',
    expectedUnit: 'lanes',
    minPlausible: 2,
    maxPlausible: 12,
  },
  {
    parameterKey: 'design_speed_kmph',
    category: 'geometric',
    regex: /(?:ruling\s+design\s+speed|design\s+speed(?:\s+of\s+at\s+least)?)\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*(?:kmph|km\/h|km\/hr)/i,
    valueType: 'number',
    expectedUnit: 'km/h',
    minPlausible: 20,
    maxPlausible: 150,
  },
  {
    parameterKey: 'right_of_way_m',
    category: 'identity',
    regex: /(?:proposed\s+right\s+of\s+way|proposed\s+row|prow|right\s+of\s+way)\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*(m|metre|meter)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
    minPlausible: 10,
    maxPlausible: 150,
  },
  {
    parameterKey: 'terrain_type',
    category: 'geometric',
    regex: /(?:terrain\s+classification|terrain\s+type|terrain)\s*[:\-]?\s*(plain|rolling|mountainous|steep)/i,
    valueType: 'string',
    expectedUnit: null,
  },

  // Traffic
  {
    parameterKey: 'base_year_aadt',
    category: 'traffic',
    regex: /(?:base\s+year\s+aadt|existing\s+aadt|aadt\s*\(\d{4}\))\s*[:\-]?\s*([\d,]+(?:\.\d+)?)\s*(?:veh|vehicles|pcu)?/i,
    valueType: 'number',
    expectedUnit: 'vehicles/day',
  },
  {
    parameterKey: 'design_year_aadt',
    category: 'traffic',
    regex: /(?:design\s+year\s+aadt|projected\s+aadt|horizon\s+year\s+aadt)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)\s*(?:veh|vehicles|pcu)?/i,
    valueType: 'number',
    expectedUnit: 'vehicles/day',
  },
  {
    parameterKey: 'traffic_growth_rate_percent',
    category: 'traffic',
    regex: /(?:traffic\s+growth\s+rate|annual\s+growth\s+rate)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*%/i,
    valueType: 'number',
    expectedUnit: '%',
  },
  {
    parameterKey: 'design_traffic_msa',
    category: 'pavement',
    regex: /(?:design\s+traffic(?:\s+(?:is\s+considered\s+as|of))?|cumulative\s+standard\s+axles|design\s+msa)\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*msa\b/i,
    valueType: 'number',
    expectedUnit: 'MSA',
    minPlausible: 0.5,
    maxPlausible: 500,
  },

  // Pavement
  {
    parameterKey: 'subgrade_cbr_percent',
    category: 'pavement',
    regex: /(?:design\s+subgrade\s+cbr|soaked\s+cbr|effective\s+cbr|subgrade\s+cbr|design\s+cbr(?:\s+of\s+the\s+subgrade[^%\d\n]{0,60}|[^%\d\n]{0,25})?)\s*[:=\-|]?\s*(?<!\d)(\d+(?:\.\d+)?)\s*%/i,
    valueType: 'number',
    expectedUnit: '%',
    minPlausible: 1,
    maxPlausible: 30,
  },
  {
    parameterKey: 'bc_layer_thickness_mm',
    category: 'pavement',
    regex: /(?:bituminous\s+concrete|\bbc\b)\s*(?:\([^)]*\))?\s*(?:surface\s+course)?\s*(?:thickness|layer)?\s*[:\-|]?\s*(?<!\d)(\d+(?:\.\d+)?)\s*(mm|cm)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 15,
    maxPlausible: 150,
  },
  {
    parameterKey: 'bc_layer_thickness_mm',
    category: 'pavement',
    regex: /\b(\d+(?:\.\d+)?)\s*(mm|cm)\s+(?:thick\s+)?(?:bituminous\s+concrete|\bbc\b)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 15,
    maxPlausible: 150,
  },
  {
    parameterKey: 'dbm_layer_thickness_mm',
    category: 'pavement',
    regex: /(?:dense\s+bituminous\s+macadam|\bdbm\b|bituminous\s+layer\s+thickness)\s*(?:\([^)]*\))?\s*(?:binder\s+course)?\s*(?:thickness|layer)?\s*[:\-|]?\s*(?<!\d)(\d+(?:\.\d+)?)\s*(mm|cm)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 25,
    maxPlausible: 300,
  },
  {
    parameterKey: 'dbm_layer_thickness_mm',
    category: 'pavement',
    regex: /\b(\d+(?:\.\d+)?)\s*(mm|cm)\s+(?:thick\s+)?(?:dense\s+bituminous\s+macadam|\bdbm\b)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 25,
    maxPlausible: 300,
  },
  {
    parameterKey: 'wmm_layer_thickness_mm',
    category: 'pavement',
    regex: /(?:wet\s+mix\s+macadam|\bwmm\b|base\s+course\s+thickness)\s*(?:\([^)]*\))?\s*(?:base)?\s*(?:thickness|layer)?\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*(mm|cm)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 50,
    maxPlausible: 500,
  },
  {
    parameterKey: 'wmm_layer_thickness_mm',
    category: 'pavement',
    regex: /\b(\d+(?:\.\d+)?)\s*(mm|cm)\s+(?:reinforced\s+)?(?:wet\s+mix\s+macadam|\bwmm\b)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 50,
    maxPlausible: 500,
  },
  {
    parameterKey: 'gsb_layer_thickness_mm',
    category: 'pavement',
    regex: /(?:granular\s+sub[\s-]*base|\bgsb\b|subbase\s+thickness)\s*(?:\([^)]*\))?\s*(?:subbase)?\s*(?:thickness|layer)?\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*(mm|cm)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 50,
    maxPlausible: 500,
  },
  {
    parameterKey: 'gsb_layer_thickness_mm',
    category: 'pavement',
    regex: /\b(\d+(?:\.\d+)?)\s*(mm|cm)\s+(?:thick\s+)?(?:granular\s+sub[\s-]*base|\bgsb\b)\b/i,
    valueType: 'number',
    expectedUnit: 'mm',
    minPlausible: 50,
    maxPlausible: 500,
  },
  {
    parameterKey: 'carriageway_width_m',
    category: 'geometric',
    regex: /(?:total\s+carriageway\s+width|main\s+carriageway\s+width|carriageway\s+width)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(m|metre|meter)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
    minPlausible: 3.0,
    maxPlausible: 30.0,
  },
  {
    parameterKey: 'lane_width_m',
    category: 'geometric',
    regex: /(?:lane\s+width)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(m|mm)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
    minPlausible: 1.5,
    maxPlausible: 6.0,
  },
  {
    parameterKey: 'paved_shoulder_width_m',
    category: 'geometric',
    regex: /(?:paved\s+shoulder\s+width|paved\s+shoulder)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(m)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
  },
  {
    parameterKey: 'minimum_curve_radius_m',
    category: 'geometric',
    regex: /(?:minimum\s+(?:horizontal\s+)?curve\s+radius|provided\s+min\.?\s+radius)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(m)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
  },
  {
    parameterKey: 'stopping_sight_distance_m',
    category: 'geometric',
    regex: /(?:stopping\s+sight\s+distance|\bssd\b)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(m)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
  },
  {
    parameterKey: 'superelevation_percent',
    category: 'geometric',
    regex: /(?:maximum\s+superelevation|design\s+superelevation|superelevation)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*%/i,
    valueType: 'number',
    expectedUnit: '%',
  },
  {
    parameterKey: 'vertical_clearance_m',
    category: 'structures',
    regex: /(?:vup\s+clearance|(?<!lvup.{0,40})(?:vertical\s+clearance|minimum\s+headroom))\s*[:\-|]?\s*(\d+(?:\.\d+)?)\s*(m)\b/i,
    valueType: 'number',
    expectedUnit: 'm',
  },

  // Drainage / Hydrology
  {
    parameterKey: 'catchment_area_sq_km',
    category: 'drainage',
    regex: /(?:catchment\s+area)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(sq\.?\s*km|km2|ha|hectares?)\b/i,
    valueType: 'number',
    expectedUnit: 'sq km',
  },
  {
    parameterKey: 'rainfall_intensity_mm_hr',
    category: 'drainage',
    regex: /(?:rainfall\s+intensity|design\s+rainfall\s+intensity)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(mm\/hr|mm\/h)\b/i,
    valueType: 'number',
    expectedUnit: 'mm/hr',
  },
  {
    parameterKey: 'runoff_coefficient',
    category: 'drainage',
    regex: /(?:runoff\s+coefficient(?:\s*\(?c\)?)?)\s*[:\-]?\s*(0\.\d+|1\.0)\b/i,
    valueType: 'number',
    expectedUnit: null,
  },
  {
    parameterKey: 'design_discharge_cumecs',
    category: 'drainage',
    regex: /(?:design\s+discharge|peak\s+discharge|design\s+flood\s+discharge)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(cumecs|m3\/s|m\^3\/s)\b/i,
    valueType: 'number',
    expectedUnit: 'cumecs',
  },
  {
    parameterKey: 'culvert_size',
    category: 'drainage',
    regex: /(?:proposed\s+culvert\s+size|box\s+culvert\s+vent|culvert\s+vent\s+size)\s*[:\-]?\s*(\d+\s*x\s*\d+(?:\.\d+)?\s*m?\s*x\s*\d+(?:\.\d+)?\s*m)/i,
    valueType: 'string',
    expectedUnit: 'm',
  },
  {
    parameterKey: 'culvert_slope_percent',
    category: 'drainage',
    regex: /(?:bed\s+slope|culvert\s+slope|longitudinal\s+slope)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*%/i,
    valueType: 'number',
    expectedUnit: '%',
  },

  // Structures
  {
    parameterKey: 'major_bridge_count',
    category: 'structures',
    regex: /(?:major\s+bridges?(?:\s+count)?)\s*[:\-]?\s*(\d+)\s*(?:nos?|numbers?)?\b/i,
    valueType: 'number',
    expectedUnit: 'nos',
  },
  {
    parameterKey: 'minor_bridge_count',
    category: 'structures',
    regex: /(?:minor\s+bridges?(?:\s+count)?)\s*[:\-]?\s*(\d+)\s*(?:nos?|numbers?)?\b/i,
    valueType: 'number',
    expectedUnit: 'nos',
  },
  {
    parameterKey: 'culvert_count',
    category: 'structures',
    regex: /(?:total\s+culverts|box\/pipe\s+culverts|culverts?\s+count)\s*[:\-]?\s*(\d+)\s*(?:nos?|numbers?)?\b/i,
    valueType: 'number',
    expectedUnit: 'nos',
  },
  {
    parameterKey: 'vup_count',
    category: 'structures',
    regex: /(?:vehicular\s+underpass(?:es)?|vups?)\s*[:\-]?\s*(\d+)\s*(?:nos?|numbers?)?\b/i,
    valueType: 'number',
    expectedUnit: 'nos',
  },

  // Cost
  {
    parameterKey: 'total_project_cost_crore',
    category: 'cost',
    regex: /(?:total\s+(?:civil|project)\s+cost|civil\s+construction\s+cost(?:\s*\([^)]*\))?|estimated\s+civil\s+cost|abstract\s+total)\s*[:\-|]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d+)?)\s*(crore|cr\.?|lakh|lakhs)\b/i,
    valueType: 'number',
    expectedUnit: 'INR Crore',
  },
];

function makeParamId(): string {
  return `PAR-${crypto.randomUUID().slice(0, 8)}`;
}

function findLineBbox(lines: TextLine[], snippet: string): TextLine['bbox'] | null {
  const cleanSnippet = snippet.slice(0, 40).toLowerCase();
  const hit = lines.find((l) => l.text.toLowerCase().includes(cleanSnippet));
  return hit ? hit.bbox : null;
}

export function extractFromDocuments(
  projectId: string,
  documents: DocumentRecord[],
  pagesByDoc: Map<string, PageRecord[]>
): { parameters: ExtractedParameter[]; boqItems: BOQItem[]; chainageEvents: Array<{ docType: DocumentRecord['documentType']; fileName: string; page: number; km: number; text: string; scheduleGroup?: string }> } {
  const parameters: ExtractedParameter[] = [];
  const boqItems: BOQItem[] = [];
  const chainageEvents: Array<{ docType: DocumentRecord['documentType']; fileName: string; page: number; km: number; text: string; scheduleGroup?: string }> = [];

  for (const doc of documents) {
    const pages = pagesByDoc.get(doc.documentId) ?? [];
    let isServiceRoadChapter = false;

    for (const page of pages) {
      const pageLower = page.text.toLowerCase();
      if (
        !/\.{4,}/.test(pageLower) &&
        /(?:^|\n)\s*(?:8(?:\.\d+)*\.?\s*.*service\s+road|for\s+the\s+service\s+road\s+the\s+design)/im.test(page.text)
      ) {
        isServiceRoadChapter = true;
      } else if (
        !/\.{4,}/.test(pageLower) &&
        /(?:^|\n)\s*(?:7(?:\.\d+)*\.?\s*.*pavement\s+design|main\s+carriageway\s+(?:flexible\s+)?pavement\s+design)/im.test(page.text)
      ) {
        isServiceRoadChapter = false;
      }

      const isMapDiagramPage =
        /typical\s+map\s+view|figure\s+\d+[-.\d]*\s+.*map|key\s+plan\s+of\s+existing/i.test(pageLower);
      let scheduleGroupIdx = 0;

      // 1) Extract Start / End Chainage pairs explicitly
      for (const line of page.lines) {
        if (/^(?:at\s+(?:major|minor)\s+bridge|table\s+\d+|sub\s+estimate)/i.test(line.text.trim())) {
          scheduleGroupIdx++;
        }
        const startEndMatch = line.text.match(
          /start\s+chainage\s*[:\-|]?\s*(?:km|ch\.?)?\s*(\d{1,4}\s*\+\s*\d{1,3})/i
        );
        if (startEndMatch) {
          const val = parseChainageKm(startEndMatch[1]);
          if (val !== null) {
            parameters.push({
              parameterId: makeParamId(),
              projectId,
              parameterKey: 'start_chainage_km',
              category: 'identity',
              value: startEndMatch[1],
              unit: 'km',
              normalizedValue: val,
              normalizedUnit: 'km',
              chainageStartKm: val,
              chainageEndKm: null,
              sourceDocumentId: doc.documentId,
              sourceFileName: doc.fileName,
              sourceDocType: doc.documentType,
              sourcePage: page.pageNumber,
              sourceSection: page.sectionPath,
              sourceTableId: null,
              sourceText: line.text,
              bbox: line.bbox,
              extractionMethod: 'regex_rule',
              confidence: 0.92,
              status: 'extracted',
            });
          }
        }

        const endMatch = line.text.match(
          /end\s+chainage\s*[:\-|]?\s*(?:km|ch\.?)?\s*(\d{1,4}\s*\+\s*\d{1,3})/i
        );
        if (endMatch) {
          const val = parseChainageKm(endMatch[1]);
          if (val !== null) {
            parameters.push({
              parameterId: makeParamId(),
              projectId,
              parameterKey: 'end_chainage_km',
              category: 'identity',
              value: endMatch[1],
              unit: 'km',
              normalizedValue: val,
              normalizedUnit: 'km',
              chainageStartKm: null,
              chainageEndKm: val,
              sourceDocumentId: doc.documentId,
              sourceFileName: doc.fileName,
              sourceDocType: doc.documentType,
              sourcePage: page.pageNumber,
              sourceSection: page.sectionPath,
              sourceTableId: null,
              sourceText: line.text,
              bbox: line.bbox,
              extractionMethod: 'regex_rule',
              confidence: 0.92,
              status: 'extracted',
            });
          }
        }

        // Also detect Design Ch. X+XXX to Design Ch. Y+YYY header declarations
        const corridorSpanMatch = line.text.match(
          /design\s+ch(?:ainage)?\.?\s*(?:km)?\s*(\d{1,4}\s*\+\s*\d{1,3})\s*(?:to|-|–)\s*(?:design\s*)?(?:ch(?:ainage)?\.?)?\s*(?:km)?\s*(\d{1,4}\s*\+\s*\d{1,3})/i
        );
        if (corridorSpanMatch) {
          const sKm = parseChainageKm(corridorSpanMatch[1]);
          const eKm = parseChainageKm(corridorSpanMatch[2]);
          if (sKm !== null) {
            parameters.push({
              parameterId: makeParamId(),
              projectId,
              parameterKey: 'start_chainage_km',
              category: 'identity',
              value: corridorSpanMatch[1],
              unit: 'km',
              normalizedValue: sKm,
              normalizedUnit: 'km',
              chainageStartKm: sKm,
              chainageEndKm: eKm,
              sourceDocumentId: doc.documentId,
              sourceFileName: doc.fileName,
              sourceDocType: doc.documentType,
              sourcePage: page.pageNumber,
              sourceSection: page.sectionPath,
              sourceTableId: null,
              sourceText: line.text,
              bbox: line.bbox,
              extractionMethod: 'regex_rule',
              confidence: 0.94,
              status: 'extracted',
            });
          }
          if (eKm !== null) {
            parameters.push({
              parameterId: makeParamId(),
              projectId,
              parameterKey: 'end_chainage_km',
              category: 'identity',
              value: corridorSpanMatch[2],
              unit: 'km',
              normalizedValue: eKm,
              normalizedUnit: 'km',
              chainageStartKm: sKm,
              chainageEndKm: eKm,
              sourceDocumentId: doc.documentId,
              sourceFileName: doc.fileName,
              sourceDocType: doc.documentType,
              sourcePage: page.pageNumber,
              sourceSection: page.sectionPath,
              sourceTableId: null,
              sourceText: line.text,
              bbox: line.bbox,
              extractionMethod: 'regex_rule',
              confidence: 0.94,
              status: 'extracted',
            });
          }
        }

        // Capture sequential chainage entries in schedules for monotonicity check
        const scheduleCh = line.text.match(/^(?:\d+\s*\|\s*)?(?:km|ch\.?)\s*(\d{1,4}\s*\+\s*\d{1,3})\b/i);
        if (scheduleCh && !isMapDiagramPage) {
          const kmVal = parseChainageKm(scheduleCh[1]);
          if (kmVal !== null) {
            chainageEvents.push({
              docType: doc.documentType,
              fileName: doc.fileName,
              page: page.pageNumber,
              km: kmVal,
              text: line.text,
              scheduleGroup: `${doc.documentId}:${page.sectionPath}:${scheduleGroupIdx}`,
            });
          }
        }

        // 2) Run all regex rules over each line
        const chRange = extractChainageRange(line.text);
        for (const rule of LINE_PATTERNS) {
          const m = line.text.match(rule.regex);
          if (!m) continue;

          const rawCapture = m[1].trim();
          const rawUnit = m[2] ? m[2].trim() : rule.expectedUnit;

          let parsedVal: number | string = rawCapture;
          let normalizedVal: number | string = rawCapture;
          let normalizedUnit = rule.expectedUnit;

          if (rule.valueType === 'number') {
            const num = parseIndianNumber(rawCapture);
            if (num === null) continue;
            if (rule.minPlausible !== undefined && num < rule.minPlausible && num > 0) {
              // keep negative/zero so numerical sanity rules catch them!
            }
            parsedVal = num;
            if (rule.expectedUnit) {
              const norm = normalizeUnitValue(num, rawUnit, rule.expectedUnit);
              normalizedVal = norm.value;
              normalizedUnit = norm.unit;
            } else {
              normalizedVal = num;
            }
          } else {
            normalizedVal = rawCapture.toUpperCase();
          }

          const method: ExtractionMethod = doc.documentType === 'drawings' ? 'drawing_ocr' : 'regex_rule';
          const baseConf = line.text.includes('|') ? 0.93 : 0.87;
          const conf = doc.isScanned ? Number((baseConf - 0.14).toFixed(2)) : baseConf;

          parameters.push({
            parameterId: makeParamId(),
            projectId,
            parameterKey: rule.parameterKey,
            category: rule.category,
            value: parsedVal,
            unit: rawUnit,
            normalizedValue: normalizedVal,
            normalizedUnit,
            chainageStartKm: chRange.startKm,
            chainageEndKm: chRange.endKm,
            sourceDocumentId: doc.documentId,
            sourceFileName: doc.fileName,
            sourceDocType: doc.documentType,
            sourcePage: page.pageNumber,
            sourceSection: page.sectionPath,
            sourceTableId: null,
            sourceText: line.text,
            bbox: line.bbox,
            extractionMethod: method,
            confidence: conf,
            status: conf < 0.65 ? 'needs_review' : 'extracted',
          });
        }
      }

      // 3) Extract from structured tables (including BOQ tables and Pavement/Drainage tables)
      for (const table of page.tables) {
        const headerJoined = table.headers.join(' ').toLowerCase();
        const isBoqTable =
          (/item/.test(headerJoined) && /qty|quantity/.test(headerJoined) && /rate|amount/.test(headerJoined)) ||
          (/boq/i.test(doc.fileName) && /qty|quantity/.test(headerJoined) && /amount/.test(headerJoined));

        // Capture Design Speed & Curve Radii from Alignment Curve Report tables (HCR Data / VCR DATA)
        const speedColIdx = table.headers.findIndex((h) => /^design\s*speed$/i.test(h.trim()));
        if (speedColIdx >= 0 && table.rows.length > 0) {
          for (const row of table.rows.slice(0, 25)) {
            const cell = String(row[speedColIdx] ?? '');
            const sm = cell.match(/(\d+(?:\.\d+)?)\s*(?:km\/h|kmph|km\/hr)?/i);
            if (sm) {
              const spd = Number(sm[1]);
              if (spd >= 30 && spd <= 150) {
                parameters.push({
                  parameterId: makeParamId(),
                  projectId,
                  parameterKey: 'design_speed_kmph',
                  category: 'geometric',
                  value: spd,
                  unit: 'km/h',
                  normalizedValue: spd,
                  normalizedUnit: 'km/h',
                  chainageStartKm: null,
                  chainageEndKm: null,
                  sourceDocumentId: doc.documentId,
                  sourceFileName: doc.fileName,
                  sourceDocType: doc.documentType,
                  sourcePage: page.pageNumber,
                  sourceSection: page.sectionPath,
                  sourceTableId: table.tableId,
                  sourceText: `${page.sectionPath}: Design Speed = ${cell}`,
                  bbox: findLineBbox(page.lines, cell),
                  extractionMethod: 'spreadsheet_cell',
                  confidence: 0.95,
                  status: 'extracted',
                });
                break;
              }
            }
          }
        }

        // Capture RECAP Civil Cost in Rs. Cr. from NHAI Cost Estimate Recap sheets
        if (/recap/i.test(page.sectionPath)) {
          for (const row of table.rows) {
            const first = (row[0] ?? '') + ' ' + (row[1] ?? '');
            if (/total\s+civil\s+cost/i.test(first)) {
              const crVal = parseIndianNumber(String(row[2] ?? ''));
              const altCr = parseIndianNumber(String(row[1] ?? ''));
              const val = crVal && crVal < 50000 ? crVal : altCr && altCr < 50000 ? altCr : null;
              if (val) {
                parameters.push({
                  parameterId: makeParamId(),
                  projectId,
                  parameterKey: 'total_project_cost_crore',
                  category: 'cost',
                  value: val,
                  unit: 'INR Crore',
                  normalizedValue: val,
                  normalizedUnit: 'INR Crore',
                  chainageStartKm: null,
                  chainageEndKm: null,
                  sourceDocumentId: doc.documentId,
                  sourceFileName: doc.fileName,
                  sourceDocType: doc.documentType,
                  sourcePage: page.pageNumber,
                  sourceSection: page.sectionPath,
                  sourceTableId: table.tableId,
                  sourceText: row.filter(Boolean).join(' | '),
                  bbox: findLineBbox(page.lines, row[0] ?? 'Total Civil Cost'),
                  extractionMethod: 'spreadsheet_cell',
                  confidence: 0.96,
                  status: 'extracted',
                });
              }
            }
          }
        }

        // Capture structured pavement crust composition tables (where (mm) is in the header, e.g. Schedule B & IITPAVE output)
        const isRigidTable = table.rows.some((r) => /\bpqc\b|\bdlc\b/i.test(r[0] ?? ''));
        const isCrustTable =
          !isRigidTable &&
          (/thickness\s*\(mm\)|crust\s+thickness\s*\(mm\)|design\s+thickness/i.test(headerJoined) ||
            (/pavement\s+composition|layer/i.test(headerJoined) && /mm/i.test(headerJoined))) &&
          !/rigid\s*\(mm\)/i.test(headerJoined);
        if (isCrustTable && !isServiceRoadChapter) {
          const clauseHeading =
            page.lines.find((l) =>
              /^(?:5\.\d+(?:\.\d+)?|table\s+\d+[-.\d]*)\s+(?:main\s+carriageway|recommended\s+pavement|proposed\s+pavement|crust\s+composition)/i.test(
                l.text.trim()
              )
            )?.text.slice(0, 85) ??
            (table.caption && table.caption.length > 3 ? table.caption.slice(0, 85) : page.sectionPath);

          const isOverlayOrServiceCaption =
            /service\s+road|slip\s+road|overlay/i.test(table.caption) &&
            !/mcw|main\s+carriageway/i.test(table.caption);

          if (!isOverlayOrServiceCaption) {
            const valColIdx = table.headers.findIndex((h) => /thickness|main\s+carriageway/i.test(h));
            const targetIdx = valColIdx >= 0 ? valColIdx : table.headers.length - 1;
            const crustKeyMap: Array<{ rx: RegExp; key: string; min: number; max: number }> = [
              { rx: /^(?:wearing\s+course\s*\(bc\)|bituminous\s+concrete|\bbc\b)/i, key: 'bc_layer_thickness_mm', min: 15, max: 150 },
              { rx: /^(?:binder\s+course\s*\(dbm\)|dense\s+bituminous\s+macadam|\bdbm\b)/i, key: 'dbm_layer_thickness_mm', min: 25, max: 300 },
              { rx: /(?:wet\s+mix\s+macadam|\bwmm\b)/i, key: 'wmm_layer_thickness_mm', min: 50, max: 500 },
              { rx: /(?:granular\s+sub[\s-]*base|\bgsb\b)/i, key: 'gsb_layer_thickness_mm', min: 50, max: 500 },
            ];
            for (const row of table.rows) {
              const label = (row[0] ?? '').trim();
              const rawCell = (row[targetIdx] ?? row[row.length - 1] ?? '').trim();
              const numMatch = rawCell.match(/^(\d+(?:\.\d+)?)\s*(mm)?$/i);
              if (!label || !numMatch) continue;
              const mmVal = Number(numMatch[1]);
              for (const ck of crustKeyMap) {
                if (ck.rx.test(label) && mmVal >= ck.min && mmVal <= ck.max) {
                  parameters.push({
                    parameterId: makeParamId(),
                    projectId,
                    parameterKey: ck.key,
                    category: 'pavement',
                    value: mmVal,
                    unit: 'mm',
                    normalizedValue: mmVal,
                    normalizedUnit: 'mm',
                    chainageStartKm: null,
                    chainageEndKm: null,
                    sourceDocumentId: doc.documentId,
                    sourceFileName: doc.fileName,
                    sourceDocType: doc.documentType,
                    sourcePage: page.pageNumber,
                    sourceSection: clauseHeading,
                    sourceTableId: table.tableId,
                    sourceText: row.filter(Boolean).join(' | '),
                    bbox: findLineBbox(page.lines, row.filter(Boolean).join(' | ')),
                    extractionMethod: 'table_extraction',
                    confidence: 0.97,
                    status: 'extracted',
                  });
                  break;
                }
              }
            }
          }
        }

        if (isBoqTable) {
          for (const row of table.rows) {
            if (row.length < 4) continue;
            const joined = row.join(' | ');
            if (/total|sub[\s-]*total|grand/i.test(row[0] + ' ' + (row[1] ?? ''))) continue;

            // Find numeric tail columns: quantity, unit, rate, amount
            const itemCode = row[0]?.trim() || 'ITEM';
            const desc = row[1]?.trim() || '';
            if (!desc || desc.length < 3) continue;

            // Try to locate quantity, unit, rate, amount across cells
            const nums: Array<{ idx: number; val: number }> = [];
            let unitCell = '';
            for (let c = 2; c < row.length; c++) {
              const cell = row[c].trim();
              if (/^(cum|sqm|rmt|m|km|mt|nos|no|ls|each|kg|tonne)$/i.test(cell)) {
                unitCell = cell.toLowerCase();
              } else {
                const n = parseIndianNumber(cell);
                if (n !== null && /^[-₹,\d.\s]+$/.test(cell)) {
                  nums.push({ idx: c, val: n });
                }
              }
            }

            if (nums.length >= 3) {
              const quantity = nums[nums.length - 3].val;
              const rate = nums[nums.length - 2].val;
              const amount = nums[nums.length - 1].val;
              const computedAmount = Number((quantity * rate).toFixed(2));

              let layerTag: string | null = null;
              if (/\bdbm\b|dense\s+bituminous\s+macadam/i.test(desc)) layerTag = 'DBM';
              else if (/\bbc\b|bituminous\s+concrete/i.test(desc)) layerTag = 'BC';
              else if (/\bwmm\b|wet\s+mix\s+macadam/i.test(desc)) layerTag = 'WMM';
              else if (/\bgsb\b|granular\s+sub/i.test(desc)) layerTag = 'GSB';
              else if (/box\s+culvert|pipe\s+culvert/i.test(desc)) layerTag = 'CULVERT';
              else if (/major\s+bridge|minor\s+bridge|vup/i.test(desc)) layerTag = 'STRUCTURE';

              let thicknessMm: number | null = null;
              const thickMatch = desc.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
              if (thickMatch) thicknessMm = Number(thickMatch[1]);

              const bbox = findLineBbox(page.lines, desc);
              boqItems.push({
                itemId: `BOQ-${crypto.randomUUID().slice(0, 8)}`,
                projectId,
                documentId: doc.documentId,
                fileName: doc.fileName,
                pageNumber: page.pageNumber,
                itemCode,
                description: desc,
                layerTag,
                thicknessMm,
                quantity,
                unit: unitCell || 'cum',
                rate,
                amount,
                computedAmount,
                sourceText: joined,
                bbox,
              });

              // Also emit layer thickness parameter from BOQ if present!
              if (layerTag && thicknessMm !== null) {
                const keyMap: Record<string, string> = {
                  DBM: 'dbm_layer_thickness_mm',
                  BC: 'bc_layer_thickness_mm',
                  WMM: 'wmm_layer_thickness_mm',
                  GSB: 'gsb_layer_thickness_mm',
                };
                if (keyMap[layerTag]) {
                  parameters.push({
                    parameterId: makeParamId(),
                    projectId,
                    parameterKey: keyMap[layerTag],
                    category: 'pavement',
                    value: thicknessMm,
                    unit: 'mm',
                    normalizedValue: thicknessMm,
                    normalizedUnit: 'mm',
                    chainageStartKm: extractChainageRange(desc).startKm,
                    chainageEndKm: extractChainageRange(desc).endKm,
                    sourceDocumentId: doc.documentId,
                    sourceFileName: doc.fileName,
                    sourceDocType: doc.documentType,
                    sourcePage: page.pageNumber,
                    sourceSection: page.sectionPath,
                    sourceTableId: table.tableId,
                    sourceText: joined,
                    bbox,
                    extractionMethod: doc.fileName.endsWith('.xlsx') || doc.fileName.endsWith('.csv')
                      ? 'spreadsheet_cell'
                      : 'table_extraction',
                    confidence: 0.95,
                    status: 'extracted',
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  // Deduplicate identical (parameterKey + sourceDocType + sourcePage + normalizedValue)
  const seen = new Set<string>();
  const deduped: ExtractedParameter[] = [];
  for (const p of parameters) {
    const sig = `${p.parameterKey}::${p.sourceDocumentId}::${p.sourcePage}::${p.normalizedValue}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    deduped.push(p);
  }

  return { parameters: deduped, boqItems, chainageEvents };
}
