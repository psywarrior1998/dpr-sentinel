import crypto from 'node:crypto';
import type {
  BOQItem,
  ChainageSegmentSummary,
  ChecklistItemResult,
  DocumentRecord,
  DocumentType,
  EvidenceItem,
  ExtractedParameter,
  Finding,
  PageRecord,
  ProjectRecord,
  RuleDefinition,
  Severity,
} from '../types/domain.js';
import { formatChainageKm } from '../extraction/normalizer.js';
import {
  computeBoxCulvertCapacityCumecs,
  computeExpectedLayerVolumeCum,
  computeMinCurveRadiusM,
  computeRationalDischargeCumecs,
  computeRequiredSsdM,
  parseCulvertSize,
} from './ircCalculators.js';

export interface RuleExecutionOutput {
  findings: Finding[];
  checklist: ChecklistItemResult[];
  completenessScore: number;
  rulesExecuted: number;
  chainageCorridor: ChainageSegmentSummary[];
}

function makeFindingId(): string {
  return `FND-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function paramToEvidence(p: ExtractedParameter): EvidenceItem {
  return {
    documentId: p.sourceDocumentId,
    fileName: p.sourceFileName,
    docType: p.sourceDocType,
    page: p.sourcePage,
    section: p.sourceSection,
    tableId: p.sourceTableId,
    extractedValue: `${p.value}${p.unit ? ' ' + p.unit : ''}`,
    snippet: p.sourceText,
    bbox: p.bbox,
    chainageRange:
      p.chainageStartKm !== null
        ? `${formatChainageKm(p.chainageStartKm)}${p.chainageEndKm !== null ? ' - ' + formatChainageKm(p.chainageEndKm) : ''}`
        : undefined,
  };
}

function meanConfidence(evidences: ExtractedParameter[]): number {
  if (evidences.length === 0) return 0.85;
  const sum = evidences.reduce((acc, p) => acc + p.confidence, 0);
  return Number((sum / evidences.length).toFixed(2));
}

function groupByDocument(params: ExtractedParameter[]): Map<string, ExtractedParameter> {
  const map = new Map<string, ExtractedParameter>();
  for (const p of params) {
    const existing = map.get(p.sourceDocumentId);
    if (!existing || p.confidence > existing.confidence) {
      map.set(p.sourceDocumentId, p);
    }
  }
  return map;
}

function numVal(p: ExtractedParameter | undefined): number | null {
  if (!p) return null;
  const n = Number(p.normalizedValue);
  return Number.isFinite(n) ? n : null;
}

export function executeValidationEngine(
  project: ProjectRecord,
  documents: DocumentRecord[],
  pages: PageRecord[],
  parameters: ExtractedParameter[],
  boqItems: BOQItem[],
  chainageEvents: Array<{ docType: DocumentType; fileName: string; page: number; km: number; text: string; scheduleGroup?: string }>,
  rules: RuleDefinition[]
): RuleExecutionOutput {
  const findings: Finding[] = [];
  const checklist: ChecklistItemResult[] = [];
  const now = new Date().toISOString();
  const enabledRules = new Set(rules.filter((r) => r.enabled).map((r) => r.ruleId));

  const docsByType = new Map<DocumentType, DocumentRecord[]>();
  for (const d of documents) {
    const list = docsByType.get(d.documentType) ?? [];
    list.push(d);
    docsByType.set(d.documentType, list);
  }

  const allTextLower = pages.map((p) => p.text.toLowerCase()).join('\n');

  const getParams = (key: string): ExtractedParameter[] =>
    parameters.filter((p) => p.parameterKey === key);

  const bestParam = (key: string, preferredDocTypes?: DocumentType[]): ExtractedParameter | undefined => {
    const matches = getParams(key);
    if (matches.length === 0) return undefined;
    if (preferredDocTypes) {
      for (const dt of preferredDocTypes) {
        const hit = matches.find((m) => m.sourceDocType === dt);
        if (hit) return hit;
      }
    }
    return [...matches].sort((a, b) => b.confidence - a.confidence)[0];
  };

  // =========================================================================
  // 1. NHAI STAGE-CHECKLIST & COMPLETENESS RULES (R-COMP-001 .. R-COMP-013)
  // =========================================================================
  const docChecklistSpecs: Array<{
    ruleId: string;
    name: string;
    docType?: DocumentType;
    keywords: RegExp[];
    severity: Severity;
    recommendation: string;
  }> = [
    {
      ruleId: 'R-COMP-001',
      name: 'Main DPR Report (Volume I)',
      docType: 'main_report',
      keywords: [/salient\s+features/i, /executive\s+summary/i],
      severity: 'critical',
      recommendation: 'Upload the Main DPR Report (Volume I) with Salient Features & Executive Summary.',
    },
    {
      ruleId: 'R-COMP-002',
      name: 'Geometric & Pavement Design Report',
      docType: 'design_report',
      keywords: [/pavement\s+design/i, /geometric\s+design/i],
      severity: 'critical',
      recommendation: 'Upload the Design Report covering IRC:37 pavement crust and IRC:73/SP:84 alignment parameters.',
    },
    {
      ruleId: 'R-COMP-003',
      name: 'Traffic Survey & Forecast Study',
      docType: 'traffic_report',
      keywords: [/aadt/i, /traffic\s+forecast/i, /design\s+traffic.*msa/i],
      severity: 'critical',
      recommendation: 'Provide dedicated Traffic Study report or Traffic Survey + MSA Forecast section.',
    },
    {
      ruleId: 'R-COMP-004',
      name: 'Hydrology & Drainage Design Report',
      docType: 'drainage_report',
      keywords: [/catchment\s+area/i, /design\s+discharge/i],
      severity: 'critical',
      recommendation: 'Upload Hydrology & Drainage Report with catchment and culvert hydraulic sizing.',
    },
    {
      ruleId: 'R-COMP-005',
      name: 'Materials & Geotechnical Investigation',
      docType: 'materials_report',
      keywords: [/soaked\s+cbr/i, /borrow\s+area/i, /soil\s+investigation/i],
      severity: 'major',
      recommendation: 'Upload Materials & Soil Investigation report with subgrade CBR test logs.',
    },
    {
      ruleId: 'R-COMP-006',
      name: 'Structures & Bridge Schedule',
      docType: 'structures_report',
      keywords: [/major\s+bridge/i, /minor\s+bridge/i, /vehicular\s+underpass/i],
      severity: 'major',
      recommendation: 'Upload Structures Design Report and Bridge/VUP/Culvert schedule.',
    },
    {
      ruleId: 'R-COMP-007',
      name: 'Bill of Quantities (BOQ) & Cost Abstract',
      docType: 'boq',
      keywords: [/bill\s+of\s+quantities/i, /abstract\s+of\s+cost/i],
      severity: 'critical',
      recommendation: 'Upload itemized BOQ (PDF or Excel/CSV) with quantities, rates, and amounts.',
    },
    {
      ruleId: 'R-COMP-008',
      name: 'Typical Cross Sections (TCS) & Drawings',
      docType: 'drawings',
      keywords: [/typical\s+cross\s+section/i, /l-?section/i, /\bgad\b/i],
      severity: 'critical',
      recommendation: 'Upload Typical Cross Section (TCS), Plan & Profile, and GAD drawings.',
    },
    {
      ruleId: 'R-COMP-009',
      name: 'Land Acquisition (3A/3D) & ROW Plan',
      docType: 'land_acquisition',
      keywords: [/land\s+acquisition/i, /notification\s+3[ad]/i, /khasra/i],
      severity: 'major',
      recommendation: 'Attach Land Acquisition (3A/3D) status and proposed ROW schedule.',
    },
    {
      ruleId: 'R-COMP-010',
      name: 'Environmental & Forest Clearance (EIA/EMP)',
      docType: 'environment_report',
      keywords: [/environmental\s+clearance/i, /\beia\b/i, /\bemp\b/i, /forest\s+clearance/i],
      severity: 'major',
      recommendation: 'Include Environmental / Forest Clearance applicability, tree-felling list, and EMP budget.',
    },
    {
      ruleId: 'R-COMP-011',
      name: 'Stage Road Safety Audit (IRC:SP:88)',
      keywords: [/road\s+safety\s+audit/i, /irc\s*:\s*sp\s*:\s*88/i, /\brsa\b/i],
      severity: 'major',
      recommendation: 'Attach DPR-Stage Road Safety Audit (IRC:SP:88) report and designer compliance matrix.',
    },
  ];

  for (const spec of docChecklistSpecs) {
    const matchedDocs = spec.docType ? docsByType.get(spec.docType) ?? [] : [];
    const keywordMatches = spec.keywords.filter((rx) => rx.test(allTextLower)).length;

    let status: ChecklistItemResult['status'] = 'missing';
    if (matchedDocs.length > 0) status = 'present';
    else if (keywordMatches >= 2) status = 'present';
    else if (keywordMatches === 1) status = 'partial';

    checklist.push({
      ruleId: spec.ruleId,
      itemName: spec.name,
      category: 'completeness',
      status,
      severity: spec.severity,
      matchedDocuments: matchedDocs.map((d) => d.fileName),
      details:
        status === 'present'
          ? matchedDocs.length > 0
            ? `Verified in ${matchedDocs.map((d) => d.fileName).join(', ')}`
            : 'Verified via dedicated report sections'
          : status === 'partial'
            ? 'Partial mention found; standalone volume/annexure missing'
            : 'Not detected in uploaded DPR package',
    });

    if (enabledRules.has(spec.ruleId) && status !== 'present' && documents.length > 0) {
      // Evidence for completeness rule: inventory proof from uploaded package
      const firstDoc = documents[0];
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: spec.ruleId,
        ruleName: spec.name,
        severity: spec.severity,
        category: 'completeness',
        title: `Missing mandatory DPR artifact: ${spec.name}`,
        description:
          status === 'partial'
            ? `${spec.name} is only briefly referenced in text, but no dedicated volume or complete annexure was found among the ${documents.length} uploaded files.`
            : `${spec.name} is absent from the submitted ${documents.length}-document DPR package (${documents.map((d) => d.fileName).join(', ')}).`,
        whyItMatters:
          'NHAI DPR Appraisal / Checklist mandates complete technical, statutory, and safety documentation prior to Stage-I / Bid approval.',
        applicableReference: 'NHAI DPR Checklist & RFP Schedule Structure',
        chainageStartKm: null,
        chainageEndKm: null,
        evidence: [
          {
            documentId: firstDoc.documentId,
            fileName: firstDoc.fileName,
            docType: firstDoc.documentType,
            page: 1,
            section: 'Package Document Inventory',
            tableId: null,
            extractedValue: `${documents.length} files uploaded`,
            snippet: `Package inventory checked: ${documents.map((d) => `${d.fileName} [${d.documentType}]`).join('; ')}`,
            bbox: null,
          },
        ],
        formulaTrace: `Required DocType: ${spec.docType ?? 'section/annexure'} | Keyword matches: ${keywordMatches}/${spec.keywords.length}`,
        confidence: 0.94,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: spec.recommendation,
        updatedAt: now,
      });
    }
  }

  // R-COMP-012: Start/End chainage presence
  const startCh = bestParam('start_chainage_km', ['main_report', 'design_report']);
  const endCh = bestParam('end_chainage_km', ['main_report', 'design_report']);
  const projLen = bestParam('project_length_km', ['main_report', 'design_report']);
  const hasChainageTriple = Boolean(startCh && endCh && projLen);
  checklist.push({
    ruleId: 'R-COMP-012',
    itemName: 'Project Start, End Chainage & Length Declaration',
    category: 'completeness',
    status: hasChainageTriple ? 'present' : startCh || endCh || projLen ? 'partial' : 'missing',
    severity: 'critical',
    matchedDocuments: [startCh?.sourceFileName, endCh?.sourceFileName, projLen?.sourceFileName].filter(
      (v, i, a): v is string => Boolean(v) && a.indexOf(v) === i
    ),
    details: hasChainageTriple
      ? `${formatChainageKm(numVal(startCh))} to ${formatChainageKm(numVal(endCh))} (${numVal(projLen)} km)`
      : 'Missing start/end chainage or net project length',
  });

  // R-COMP-013: Revision control & approval sign-off
  const hasRevBlock = /prepared\s+by|checked\s+by|approved\s+by/i.test(allTextLower);
  checklist.push({
    ruleId: 'R-COMP-013',
    itemName: 'Revision History & Consultant Sign-off Block',
    category: 'completeness',
    status: hasRevBlock ? 'present' : 'missing',
    severity: 'moderate',
    matchedDocuments: documents.filter((d) => d.revision).map((d) => `${d.fileName} (${d.revision})`),
    details: hasRevBlock ? 'Sign-off / revision control block detected' : 'No Prepared/Checked/Approved block found',
  });

  // Compute weighted completeness score
  const scoreMap = { present: 1, partial: 0.5, missing: 0 };
  const totalCheckWeight = checklist.length || 1;
  const earnedCheck = checklist.reduce((acc, c) => acc + scoreMap[c.status], 0);
  const completenessScore = Math.round((earnedCheck / totalCheckWeight) * 100);

  // =========================================================================
  // 2. CROSS-DOCUMENT CONSISTENCY RULES (R-XDOC-001 .. R-XDOC-010)
  // =========================================================================
  const crossDocNumericSpecs: Array<{
    ruleId: string;
    ruleName: string;
    paramKey: string;
    title: string;
    severity: Severity;
    tolerance: number;
    isPercentTolerance?: boolean;
    unit: string;
    whyItMatters: string;
    reference: string;
    recommendation: string;
  }> = [
    {
      ruleId: 'R-XDOC-001',
      ruleName: 'Project Length Cross-Document Consistency',
      paramKey: 'project_length_km',
      title: 'Project length mismatch across DPR volumes',
      severity: 'critical',
      tolerance: project.tolerances.chainageKm,
      unit: 'km',
      whyItMatters: 'Length discrepancies invalidate earthwork, pavement, utility, and civil cost estimates.',
      reference: 'NHAI DPR Preparation Manual / Schedule A',
      recommendation: 'Reconcile Start/End Chainage and net design length across Main Report, Design Report, Drawings, and BOQ.',
    },
    {
      ruleId: 'R-XDOC-002',
      ruleName: 'Number of Lanes Cross-Document Consistency',
      paramKey: 'number_of_lanes',
      title: 'Laning configuration conflict across documents',
      severity: 'critical',
      tolerance: 0,
      unit: 'lanes',
      whyItMatters: 'Stale copy-paste from a 4-lane vs 6-lane template causes wrong carriageway widths, structures, and BOQ rates.',
      reference: 'IRC:SP:84 / IRC:SP:87 Scope of Project',
      recommendation: 'Verify approved laning configuration and purge conflicting lane-count references across all volumes.',
    },
    {
      ruleId: 'R-XDOC-003',
      ruleName: 'Design Speed Cross-Document Consistency',
      paramKey: 'design_speed_kmph',
      title: 'Design speed differs between reports/drawings',
      severity: 'major',
      tolerance: 0,
      unit: 'km/h',
      whyItMatters: 'Horizontal curve radii, superelevation, and stopping sight distance depend directly on ruling design speed.',
      reference: 'IRC:73 / IRC:SP:84 Section 2',
      recommendation: 'Align ruling design speed across Main Report, Geometric Design Report, and Plan & Profile sheets.',
    },
    {
      ruleId: 'R-XDOC-004',
      ruleName: 'DBM Layer Thickness Cross-Document Consistency',
      paramKey: 'dbm_layer_thickness_mm',
      title: 'Bituminous (DBM) layer thickness mismatch across Design, Drawings & BOQ',
      severity: 'critical',
      tolerance: project.tolerances.pavementThicknessMm,
      unit: 'mm',
      whyItMatters: 'DBM thickness governs structural fatigue life under MSA loading and directly drives bituminous BOQ cost.',
      reference: 'IRC:37-2018 / MoRTH Clause 505',
      recommendation: 'Reconcile DBM thickness across Pavement Design Report, Typical Cross Sections (TCS), and BOQ item descriptions.',
    },
    {
      ruleId: 'R-XDOC-004',
      ruleName: 'BC Layer Thickness Cross-Document Consistency',
      paramKey: 'bc_layer_thickness_mm',
      title: 'Wearing course (BC) thickness mismatch across documents',
      severity: 'critical',
      tolerance: project.tolerances.pavementThicknessMm,
      unit: 'mm',
      whyItMatters: 'Bituminous Concrete (BC) thickness variance changes ride quality, rut resistance, and surfacing BOQ quantities.',
      reference: 'IRC:37-2018 / MoRTH Clause 507',
      recommendation: 'Align BC layer thickness across Design Report, TCS Drawings, and BOQ.',
    },
    {
      ruleId: 'R-XDOC-005',
      ruleName: 'WMM Layer Thickness Cross-Document Consistency',
      paramKey: 'wmm_layer_thickness_mm',
      title: 'Base course (WMM) thickness mismatch across documents',
      severity: 'critical',
      tolerance: project.tolerances.pavementThicknessMm,
      unit: 'mm',
      whyItMatters: 'Granular base thickness discrepancy creates structural under-design or inflated BOQ quantities.',
      reference: 'IRC:37-2018 / MoRTH Clause 406',
      recommendation: 'Reconcile WMM thickness across Pavement Design Report, TCS Drawings, and BOQ.',
    },
    {
      ruleId: 'R-XDOC-006',
      ruleName: 'Subgrade CBR Consistency (Materials vs Pavement Design)',
      paramKey: 'subgrade_cbr_percent',
      title: 'Design Subgrade CBR conflicts with Materials / Soil Investigation Report',
      severity: 'critical',
      tolerance: 0.2,
      unit: '%',
      whyItMatters: 'Assuming higher CBR than tested soil leads to premature pavement failure and rutting unless stabilization is budgeted.',
      reference: 'IRC:37-2018 Clause 6.2 & IRC:SP:84',
      recommendation: 'Re-design pavement crust for tested 90th-percentile soaked CBR or add subgrade stabilization/borrow earth BOQ.',
    },
    {
      ruleId: 'R-XDOC-007',
      ruleName: 'Design Traffic (MSA) Consistency',
      paramKey: 'design_traffic_msa',
      title: 'Design traffic (MSA) conflicts between Traffic Study and Pavement Design',
      severity: 'major',
      tolerance: project.tolerances.trafficPercent,
      isPercentTolerance: true,
      unit: 'MSA',
      whyItMatters: 'Pavement crust thickness is directly sensitive to cumulative standard axles (MSA) over the 15-20 year design life.',
      reference: 'IRC:37-2018 Clause 4 & IRC:SP:84',
      recommendation: 'Ensure Pavement Design uses the exact finalized MSA from the Traffic Forecast chapter.',
    },
    {
      ruleId: 'R-XDOC-009',
      ruleName: 'Culvert Inventory Count Consistency',
      paramKey: 'culvert_count',
      title: 'Culvert count conflicts across DPR volumes',
      severity: 'major',
      tolerance: 0,
      unit: 'nos',
      whyItMatters: 'Missing culverts in Structures Schedule or BOQ lead to drainage bottlenecks and scope variations during EPC execution.',
      reference: 'NHAI Schedule B & Structures Inventory',
      recommendation: 'Reconcile total culvert counts across Main Report, Drainage Report, Structures Schedule, and BOQ.',
    },
    {
      ruleId: 'R-XDOC-010',
      ruleName: 'Project Civil Cost Reconciliation',
      paramKey: 'total_project_cost_crore',
      title: 'Total project cost differs between Main Report and BOQ Cost Abstract',
      severity: 'major',
      tolerance: project.tolerances.costPercent,
      isPercentTolerance: true,
      unit: 'INR Crore',
      whyItMatters: 'Financial appraisal and bid project cost (BPC) cannot proceed with conflicting project cost summaries.',
      reference: 'NHAI Financial Appraisal & Cost Abstract',
      recommendation: 'Synchronize Main Report Executive Summary cost figure with the finalized BOQ Cost Abstract.',
    },
  ];

  for (const spec of crossDocNumericSpecs) {
    if (!enabledRules.has(spec.ruleId)) continue;
    const matches = getParams(spec.paramKey);
    const byDoc = groupByDocument(matches);
    if (byDoc.size < 2) continue;

    const list = Array.from(byDoc.values());
    const numericVals = list.map((p) => Number(p.normalizedValue)).filter((n) => Number.isFinite(n));
    if (numericVals.length < 2) continue;

    const minV = Math.min(...numericVals);
    const maxV = Math.max(...numericVals);
    const diff = maxV - minV;
    const allowed = spec.isPercentTolerance ? (maxV * spec.tolerance) / 100 : spec.tolerance;

    if (diff > allowed) {
      const summary = list
        .map((p) => `${p.sourceFileName} (p.${p.sourcePage}): ${p.normalizedValue} ${spec.unit}`)
        .join(' vs ');
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: spec.ruleId,
        ruleName: spec.ruleName,
        severity: spec.severity,
        category: 'cross_document_consistency',
        title: spec.title,
        description: `Conflicting ${spec.paramKey.replace(/_/g, ' ')} values detected across documents: ${summary}. Variance = ${diff.toFixed(2)} ${spec.unit} (tolerance: ${allowed.toFixed(2)} ${spec.unit}).`,
        whyItMatters: spec.whyItMatters,
        applicableReference: spec.reference,
        chainageStartKm: list.find((l) => l.chainageStartKm !== null)?.chainageStartKm ?? null,
        chainageEndKm: list.find((l) => l.chainageEndKm !== null)?.chainageEndKm ?? null,
        evidence: list.map(paramToEvidence),
        formulaTrace: `Observed Range: [${minV}, ${maxV}] ${spec.unit} | Delta: ${diff.toFixed(2)} > Allowed: ${allowed.toFixed(2)}`,
        confidence: meanConfidence(list),
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: spec.recommendation,
        updatedAt: now,
      });
    }
  }

  // R-XDOC-008: Culvert vent size cross-doc string comparison
  if (enabledRules.has('R-XDOC-008')) {
    const culvertSizes = getParams('culvert_size');
    const byDoc = groupByDocument(culvertSizes);
    if (byDoc.size >= 2) {
      const list = Array.from(byDoc.values());
      const normSet = new Set(list.map((l) => String(l.normalizedValue).replace(/\s+/g, '')));
      if (normSet.size > 1) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-XDOC-008',
          ruleName: 'Culvert & Drainage Size Consistency',
          severity: 'major',
          category: 'cross_document_consistency',
          title: 'Culvert vent dimensions differ across Drainage Report, Structures & Drawings',
          description: `Culvert vent size differs across documents: ${list.map((l) => `${l.sourceFileName} (p.${l.sourcePage}): ${l.value}`).join(' vs ')}.`,
          whyItMatters: 'Mismatched vent size between hydrology sizing and GAD/BOQ creates flood afflux risk or contract disputes.',
          applicableReference: 'IRC:SP:13 & Structure GAD Schedule',
          chainageStartKm: list.find((l) => l.chainageStartKm !== null)?.chainageStartKm ?? null,
          chainageEndKm: list.find((l) => l.chainageEndKm !== null)?.chainageEndKm ?? null,
          evidence: list.map(paramToEvidence),
          formulaTrace: `Unique normalized specs: ${Array.from(normSet).join(' != ')}`,
          confidence: meanConfidence(list),
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Align proposed box/pipe culvert vent sizes across Hydrology Report, GAD drawings, and BOQ.',
          updatedAt: now,
        });
      }
    }
  }

  // =========================================================================
  // 3. NUMERICAL SANITY RULES (R-NUM-001 .. R-NUM-007)
  // =========================================================================
  if (enabledRules.has('R-NUM-001') && startCh && endCh && projLen) {
    const s = numVal(startCh);
    const e = numVal(endCh);
    const len = numVal(projLen);
    if (s !== null && e !== null && len !== null) {
      if (e <= s) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-NUM-001',
          ruleName: 'Chainage Arithmetic & Project Length Consistency',
          severity: 'critical',
          category: 'numerical_sanity',
          title: 'End chainage is not greater than Start chainage',
          description: `Start Chainage (${formatChainageKm(s)}) >= End Chainage (${formatChainageKm(e)}).`,
          whyItMatters: 'Invalid chainage bounds break alignment indexing and all stretch-based quantity calculations.',
          applicableReference: 'NHAI DPR Chainage Convention',
          chainageStartKm: s,
          chainageEndKm: e,
          evidence: [paramToEvidence(startCh), paramToEvidence(endCh)],
          formulaTrace: `End (${e}) - Start (${s}) = ${(e - s).toFixed(3)} km <= 0`,
          confidence: 0.96,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Correct Start and End Chainage values in the Salient Features table.',
          updatedAt: now,
        });
      } else {
        const span = Number((e - s).toFixed(3));
        for (const pLen of getParams('project_length_km')) {
          const len = numVal(pLen);
          if (len === null) continue;
          const delta = Math.abs(span - len);
          if (delta > project.tolerances.chainageKm) {
            findings.push({
              findingId: makeFindingId(),
              projectId: project.projectId,
              ruleId: 'R-NUM-001',
              ruleName: 'Chainage Arithmetic & Project Length Consistency',
              severity: 'critical',
              category: 'numerical_sanity',
              title: `Declared length (${len} km in ${pLen.sourceFileName}) does not match (End - Start) chainage span (${span} km)`,
              description: `Chainage span from ${formatChainageKm(s)} to ${formatChainageKm(e)} equals ${span.toFixed(2)} km, whereas ${pLen.sourceFileName} (p.${pLen.sourcePage}) states Project Length = ${len.toFixed(2)} km (difference: ${delta.toFixed(2)} km).`,
              whyItMatters: 'Unexplained chainage equation discrepancies often indicate unadjusted bypass lengths or omitted stretches.',
              applicableReference: 'NHAI Schedule A Chainage Equation',
              chainageStartKm: s,
              chainageEndKm: e,
              evidence: [paramToEvidence(startCh), paramToEvidence(endCh), paramToEvidence(pLen)],
              formulaTrace: `|(${e} - ${s}) - ${len}| = ${delta.toFixed(3)} km > tolerance ${project.tolerances.chainageKm} km`,
              confidence: 0.94,
              reviewStatus: 'open',
              reviewerComment: '',
              recommendedAction: 'Document explicit chainage equation (bypass/realignment gain/loss) or correct project length.',
              updatedAt: now,
            });
            break;
          }
        }
      }
    }
  }

  // R-NUM-002: Zero/negative dimensions
  if (enabledRules.has('R-NUM-002')) {
    const nonPositive = parameters.filter(
      (p) =>
        typeof p.normalizedValue === 'number' &&
        p.normalizedValue <= 0 &&
        p.parameterKey !== 'start_chainage_km'
    );
    if (nonPositive.length > 0) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-NUM-002',
        ruleName: 'Positive Engineering Dimensions & Quantities',
        severity: 'critical',
        category: 'numerical_sanity',
        title: 'Zero or negative engineering parameter detected',
        description: `Detected non-positive parameter values: ${nonPositive.map((p) => `${p.parameterKey}=${p.value}`).join(', ')}.`,
        whyItMatters: 'Negative or zero physical dimensions indicate transcription or formula errors.',
        applicableReference: 'Deterministic Engineering Sanity Check',
        chainageStartKm: null,
        chainageEndKm: null,
        evidence: nonPositive.map(paramToEvidence),
        formulaTrace: `Count <= 0: ${nonPositive.length}`,
        confidence: 0.97,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Correct invalid non-positive entries in source tables.',
        updatedAt: now,
      });
    }
  }

  // R-NUM-003: Lane width plausibility [3.0m, 3.75m]
  if (enabledRules.has('R-NUM-003')) {
    const laneWidths = getParams('lane_width_m');
    const badLane = laneWidths.find((p) => {
      const v = numVal(p);
      return v !== null && (v < 3.0 || v > 3.75);
    });
    if (badLane) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-NUM-003',
        ruleName: 'Lane Width Plausibility',
        severity: 'major',
        category: 'numerical_sanity',
        title: `Non-standard lane width (${badLane.normalizedValue} m) outside IRC [3.0 - 3.75 m]`,
        description: `Extracted lane width of ${badLane.normalizedValue} m in ${badLane.sourceFileName} (p.${badLane.sourcePage}) falls outside standard IRC carriageway lane width (typically 3.5 m).`,
        whyItMatters: 'Sub-standard lane widths impair capacity and safety on National Highways.',
        applicableReference: 'IRC:SP:84 / IRC:SP:87 Section 2',
        chainageStartKm: badLane.chainageStartKm,
        chainageEndKm: badLane.chainageEndKm,
        evidence: [paramToEvidence(badLane)],
        formulaTrace: `${badLane.normalizedValue} m not in [3.0, 3.75] m`,
        confidence: badLane.confidence,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Confirm 3.5 m standard lane width or attach IRC relaxation justification.',
        updatedAt: now,
      });
    }
  }

  // R-NUM-004: Base vs Design Year AADT
  if (enabledRules.has('R-NUM-004')) {
    const baseAadt = bestParam('base_year_aadt');
    const desAadt = bestParam('design_year_aadt');
    const bVal = numVal(baseAadt);
    const dVal = numVal(desAadt);
    if (baseAadt && desAadt && bVal !== null && dVal !== null && dVal <= bVal) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-NUM-004',
        ruleName: 'Traffic Growth Consistency',
        severity: 'major',
        category: 'numerical_sanity',
        title: 'Design Year AADT is not greater than Base Year AADT',
        description: `Design Year AADT (${dVal}) <= Base Year AADT (${bVal}).`,
        whyItMatters: 'Erroneous horizon traffic invalidates lane-capacity and pavement MSA projections.',
        applicableReference: 'IRC:108 / IRC:SP:84 Traffic Forecast',
        chainageStartKm: null,
        chainageEndKm: null,
        evidence: [paramToEvidence(baseAadt), paramToEvidence(desAadt)],
        formulaTrace: `Design AADT (${dVal}) <= Base AADT (${bVal})`,
        confidence: 0.91,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Verify traffic projection growth factors and horizon-year AADT.',
        updatedAt: now,
      });
    }
  }

  // R-NUM-005: BOQ Line-item Arithmetic (Quantity * Rate = Amount)
  if (enabledRules.has('R-NUM-005') && boqItems.length > 0) {
    const badItems = boqItems.filter((item) => {
      if (item.amount <= 0 || item.computedAmount <= 0) return false;
      const pctErr = (Math.abs(item.amount - item.computedAmount) / item.computedAmount) * 100;
      return pctErr > project.tolerances.boqAmountPercent;
    });
    if (badItems.length > 0) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-NUM-005',
        ruleName: 'BOQ Line-Item Arithmetic Check',
        severity: 'major',
        category: 'numerical_sanity',
        title: `${badItems.length} BOQ item(s) fail Quantity × Rate = Amount check`,
        description: badItems
          .slice(0, 4)
          .map(
            (i) =>
              `Item ${i.itemCode} (${i.description.slice(0, 45)}): Qty ${i.quantity} × Rate ${i.rate} = ${i.computedAmount.toLocaleString('en-IN')}, but BOQ states ${i.amount.toLocaleString('en-IN')}`
          )
          .join(' | '),
        whyItMatters: 'Arithmetic errors in BOQ tables distort the Estimated Project Cost and bid evaluation.',
        applicableReference: 'MoRTH Standard Data Book / Financial Appraisal',
        chainageStartKm: null,
        chainageEndKm: null,
        evidence: badItems.slice(0, 5).map((i) => ({
          documentId: i.documentId,
          fileName: i.fileName,
          docType: 'boq',
          page: i.pageNumber,
          section: 'Bill of Quantities',
          tableId: i.itemCode,
          extractedValue: `Reported: ${i.amount} | Expected: ${i.computedAmount}`,
          snippet: i.sourceText,
          bbox: i.bbox,
        })),
        formulaTrace: `Tolerance: ±${project.tolerances.boqAmountPercent}% | Mismatched items: ${badItems.length}/${boqItems.length}`,
        confidence: 0.96,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Audit and recalculate BOQ spreadsheet formulas for flagged item codes.',
        updatedAt: now,
      });
    }
  }

  // R-NUM-007: Chainage monotonicity / duplicates
  if (enabledRules.has('R-NUM-007') && chainageEvents.length > 2) {
    const byDoc = new Map<string, typeof chainageEvents>();
    for (const ev of chainageEvents) {
      const arr = byDoc.get(ev.fileName) ?? [];
      arr.push(ev);
      byDoc.set(ev.fileName, arr);
    }
    for (const [fileName, events] of byDoc.entries()) {
      for (let i = 1; i < events.length; i++) {
        if (
          events[i].scheduleGroup &&
          events[i - 1].scheduleGroup &&
          events[i].scheduleGroup !== events[i - 1].scheduleGroup
        ) {
          continue;
        }
        if (events[i].km < events[i - 1].km - 0.001) {
          findings.push({
            findingId: makeFindingId(),
            projectId: project.projectId,
            ruleId: 'R-NUM-007',
            ruleName: 'Chainage Monotonicity & Sequence Check',
            severity: 'major',
            category: 'numerical_sanity',
            title: `Non-monotonic chainage jump in ${fileName}`,
            description: `Schedule chainage regresses from ${formatChainageKm(events[i - 1].km)} (p.${events[i - 1].page}) back to ${formatChainageKm(events[i].km)} (p.${events[i].page}).`,
            whyItMatters: 'Out-of-order or overlapping chainages cause omitted stretches or double-counted structures.',
            applicableReference: 'NHAI Alignment & Strip Plan Standards',
            chainageStartKm: events[i].km,
            chainageEndKm: events[i - 1].km,
            evidence: [
              {
                documentId: documents.find((d) => d.fileName === fileName)?.documentId ?? '',
                fileName,
                docType: events[i].docType,
                page: events[i - 1].page,
                section: 'Chainage Schedule',
                tableId: null,
                extractedValue: formatChainageKm(events[i - 1].km),
                snippet: events[i - 1].text,
                bbox: null,
              },
              {
                documentId: documents.find((d) => d.fileName === fileName)?.documentId ?? '',
                fileName,
                docType: events[i].docType,
                page: events[i].page,
                section: 'Chainage Schedule',
                tableId: null,
                extractedValue: formatChainageKm(events[i].km),
                snippet: events[i].text,
                bbox: null,
              },
            ],
            formulaTrace: `Ch[${i - 1}] = ${events[i - 1].km} km > Ch[${i}] = ${events[i].km} km`,
            confidence: 0.88,
            reviewStatus: 'open',
            reviewerComment: '',
            recommendedAction: 'Sort and reconcile chainage schedule rows to ensure monotonic progression.',
            updatedAt: now,
          });
          break;
        }
      }
    }
  }

  // R-NUM-008: Sub-Estimate sequence gap check in Cost Recap sheets
  if (enabledRules.has('R-NUM-008')) {
    const recapPages = pages.filter((p) => /recap/i.test(p.sectionPath));
    for (const rp of recapPages) {
      const subNums = new Set<number>();
      for (const line of rp.lines) {
        const m = line.text.match(/sub\s+estimate\s+no\.?\s*(\d+)(?:\s*[a-z])?\b/i);
        if (m) subNums.add(Number(m[1]));
      }
      if (subNums.size >= 5) {
        const sorted = Array.from(subNums).sort((a, b) => a - b);
        const missing: number[] = [];
        for (let n = sorted[0]; n <= sorted[sorted.length - 1]; n++) {
          if (!subNums.has(n)) missing.push(n);
        }
        if (missing.length > 0) {
          const doc = documents.find((d) => d.documentId === rp.documentId);
          findings.push({
            findingId: makeFindingId(),
            projectId: project.projectId,
            ruleId: 'R-NUM-008',
            ruleName: 'BOQ / Cost Recap Sub-Estimate Continuity',
            severity: 'moderate',
            category: 'numerical_sanity',
            title: `Skipped Sub-Estimate number(s) [${missing.join(', ')}] in ${rp.sectionPath}`,
            description: `${doc?.fileName ?? 'Cost Estimate'} (${rp.sectionPath}, p.${rp.pageNumber}) lists Sub-Estimates ${sorted.join(', ')}, skipping Sub-Estimate No. ${missing.join(', ')}.`,
            whyItMatters: 'Omitted Sub-Estimate headings in Cost Recapitulation sheets can indicate removed scope or unlinked cost tabs.',
            applicableReference: 'NHAI Cost Abstract & Estimate Appraisal',
            chainageStartKm: null,
            chainageEndKm: null,
            evidence: [
              {
                documentId: rp.documentId,
                fileName: doc?.fileName ?? rp.documentId,
                docType: doc?.documentType ?? 'boq',
                page: rp.pageNumber,
                section: rp.sectionPath,
                tableId: null,
                extractedValue: `Missing Sub-Estimate No. ${missing.join(', ')}`,
                snippet: rp.lines
                  .filter((l) => /sub\s+estimate\s+no/i.test(l.text))
                  .slice(0, 6)
                  .map((l) => l.text.slice(0, 65))
                  .join(' | '),
                bbox: null,
              },
            ],
            formulaTrace: `Found Sub-Estimates: [${sorted.join(', ')}] | Missing: [${missing.join(', ')}]`,
            confidence: 0.93,
            reviewStatus: 'open',
            reviewerComment: '',
            recommendedAction: `Verify whether Sub-Estimate No. ${missing.join(', ')} was intentionally deleted or omitted from Cost Recap.`,
            updatedAt: now,
          });
          break;
        }
      }
    }
  }

  // =========================================================================
  // 4. DETERMINISTIC IRC PHYSICS & ENGINEERING VALIDATORS (R-PHYS-001..008)
  // =========================================================================

  // R-PHYS-001: Volumetric BOQ Pavement Math (L * W * T vs BOQ cum)
  if (enabledRules.has('R-PHYS-001') && boqItems.length > 0) {
    const lengthParam = bestParam('project_length_km', ['design_report', 'main_report']);
    const cwParam = bestParam('carriageway_width_m', ['design_report', 'drawings', 'main_report']);
    const lanesParam = bestParam('number_of_lanes', ['design_report', 'main_report']);
    const laneWParam = bestParam('lane_width_m', ['design_report', 'drawings']);

    const lenKm = numVal(lengthParam);
    const cwWidth =
      numVal(cwParam) ??
      (numVal(lanesParam) && numVal(laneWParam) ? numVal(lanesParam)! * numVal(laneWParam)! : numVal(lanesParam) ? numVal(lanesParam)! * 3.5 : null);

    if (lenKm && cwWidth) {
      const layerSpecs: Array<{ tag: string; paramKey: string; label: string }> = [
        { tag: 'DBM', paramKey: 'dbm_layer_thickness_mm', label: 'Dense Bituminous Macadam (DBM)' },
        { tag: 'BC', paramKey: 'bc_layer_thickness_mm', label: 'Bituminous Concrete (BC)' },
        { tag: 'WMM', paramKey: 'wmm_layer_thickness_mm', label: 'Wet Mix Macadam (WMM)' },
      ];

      for (const ls of layerSpecs) {
        const thickParam = bestParam(ls.paramKey, ['design_report', 'main_report']);
        const thickMm = numVal(thickParam);
        const matchingBoq = boqItems.filter(
          (b) => b.layerTag === ls.tag && /cum|m3/i.test(b.unit)
        );
        if (!thickParam || !thickMm || matchingBoq.length === 0) continue;

        const boqQtySum = matchingBoq.reduce((s, b) => s + b.quantity, 0);
        const expectedCum = computeExpectedLayerVolumeCum(lenKm, cwWidth, thickMm);
        const pctDiff = Math.abs((boqQtySum - expectedCum) / expectedCum) * 100;

        if (pctDiff > project.tolerances.boqVolumePercent) {
          const direction = boqQtySum > expectedCum ? 'exceeds' : 'is lower than';
          findings.push({
            findingId: makeFindingId(),
            projectId: project.projectId,
            ruleId: 'R-PHYS-001',
            ruleName: 'Volumetric BOQ Pavement Quantity Verification',
            severity: 'critical',
            category: 'technical_physics',
            title: `BOQ ${ls.tag} volume (${boqQtySum.toLocaleString('en-IN')} cum) ${direction} geometric design volume (${expectedCum.toLocaleString('en-IN')} cum)`,
            description: `For ${lenKm} km × ${cwWidth} m carriageway × ${thickMm} mm ${ls.label}, theoretical main-carriageway volume is ${expectedCum.toLocaleString('en-IN')} cum, whereas BOQ specifies ${boqQtySum.toLocaleString('en-IN')} cum (${pctDiff.toFixed(1)}% variance).`,
            whyItMatters:
              'Unreconciled volumetric BOQ discrepancies expose NHAI to inflated civil cost estimates or quantity shortfall claims during construction.',
            applicableReference: 'MoRTH Section 500 & IRC:37 Geometric Volume Balance',
            chainageStartKm: numVal(startCh),
            chainageEndKm: numVal(endCh),
            evidence: [
              paramToEvidence(lengthParam!),
              paramToEvidence(thickParam),
              ...(cwParam ? [paramToEvidence(cwParam)] : []),
              ...matchingBoq.slice(0, 2).map((b) => ({
                documentId: b.documentId,
                fileName: b.fileName,
                docType: 'boq' as DocumentType,
                page: b.pageNumber,
                section: 'Bill of Quantities',
                tableId: b.itemCode,
                extractedValue: `${b.quantity.toLocaleString('en-IN')} ${b.unit}`,
                snippet: b.sourceText,
                bbox: b.bbox,
              })),
            ],
            formulaTrace: `Expected = ${lenKm * 1000} m × ${cwWidth} m × ${(thickMm / 1000).toFixed(3)} m = ${expectedCum} cum | BOQ = ${boqQtySum} cum | Variance = ${pctDiff.toFixed(1)}%`,
            confidence: 0.92,
            reviewStatus: 'open',
            reviewerComment: '',
            recommendedAction: `Verify ${ls.tag} quantity sheet for paved shoulder/taper allowances or correct thickness/length in BOQ.`,
            updatedAt: now,
          });
        }
      }
    }
  }

  // R-PHYS-002: Hydrology Rational Formula Check Q = C * I * A / 3.6
  if (enabledRules.has('R-PHYS-002')) {
    const areaP = bestParam('catchment_area_sq_km', ['drainage_report']);
    const rainP = bestParam('rainfall_intensity_mm_hr', ['drainage_report']);
    const coeffP = bestParam('runoff_coefficient', ['drainage_report']);
    const qP = bestParam('design_discharge_cumecs', ['drainage_report']);

    const A = numVal(areaP);
    const I = numVal(rainP);
    const C = numVal(coeffP) ?? 0.65;
    const Qrep = numVal(qP);

    if (areaP && rainP && qP && A !== null && I !== null && Qrep !== null) {
      const qCalc = computeRationalDischargeCumecs(C, I, A);
      const pctErr = (Math.abs(Qrep - qCalc) / Math.max(qCalc, 0.01)) * 100;
      if (pctErr > project.tolerances.dischargePercent) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-PHYS-002',
          ruleName: 'Hydrology Rational Formula Check',
          severity: 'critical',
          category: 'technical_physics',
          title: `Reported design discharge (${Qrep} cumecs) fails Rational Formula check (${qCalc} cumecs)`,
          description: `With Catchment Area A = ${A} sq km, Rainfall Intensity I = ${I} mm/hr, and Runoff Coefficient C = ${C}, Rational Method gives Q = ${qCalc} cumecs, whereas Drainage Report states ${Qrep} cumecs (${pctErr.toFixed(1)}% error).`,
          whyItMatters: 'Underestimated flood discharge leads to highway overtopping and structural washout during monsoon peaks.',
          applicableReference: 'IRC:SP:13 / IRC:SP:42 Rational Formula',
          chainageStartKm: qP.chainageStartKm,
          chainageEndKm: qP.chainageEndKm,
          evidence: [paramToEvidence(areaP), paramToEvidence(rainP), ...(coeffP ? [paramToEvidence(coeffP)] : []), paramToEvidence(qP)],
          formulaTrace: `Q_calc = (${C} × ${I} × ${A}) / 3.6 = ${qCalc} cumecs vs Reported ${Qrep} cumecs (${pctErr.toFixed(1)}% diff)`,
          confidence: 0.93,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Audit catchment area units, runoff coefficient C, and time-of-concentration rainfall intensity.',
          updatedAt: now,
        });
      }
    }
  }

  // R-PHYS-003: Manning's Culvert Capacity Check (Q_cap >= Q_design)
  if (enabledRules.has('R-PHYS-003')) {
    const qP = bestParam('design_discharge_cumecs', ['drainage_report']);
    const sizeP = bestParam('culvert_size', ['drainage_report', 'structures_report']);
    const slopeP = bestParam('culvert_slope_percent', ['drainage_report']);
    const Qrep = numVal(qP);
    if (qP && sizeP && Qrep !== null) {
      const geom = parseCulvertSize(String(sizeP.value));
      if (geom) {
        const slope = numVal(slopeP) ?? 0.5;
        const { capacityCumecs, velocityMs } = computeBoxCulvertCapacityCumecs(geom, slope);
        if (capacityCumecs < Qrep) {
          findings.push({
            findingId: makeFindingId(),
            projectId: project.projectId,
            ruleId: 'R-PHYS-003',
            ruleName: 'Culvert Hydraulic Capacity (Manning Check)',
            severity: 'critical',
            category: 'technical_physics',
            title: `Proposed culvert (${sizeP.value}) capacity (${capacityCumecs} cumecs) < design discharge (${Qrep} cumecs)`,
            description: `Manning's hydraulic analysis at 85% design depth (n=0.015, slope=${slope}%) yields capacity ${capacityCumecs} cumecs (velocity ${velocityMs} m/s), which cannot safely pass the stated ${Qrep} cumecs design flood.`,
            whyItMatters: 'Insufficient culvert vent capacity causes upstream flooding, road submergence, and embankment scouring.',
            applicableReference: 'IRC:SP:13 Hydraulic Design of Culverts',
            chainageStartKm: sizeP.chainageStartKm ?? qP.chainageStartKm,
            chainageEndKm: sizeP.chainageEndKm ?? qP.chainageEndKm,
            evidence: [paramToEvidence(sizeP), paramToEvidence(qP), ...(slopeP ? [paramToEvidence(slopeP)] : [])],
            formulaTrace: `Manning Q_cap = ${capacityCumecs} cumecs < Q_design = ${Qrep} cumecs (Deficit: ${(Qrep - capacityCumecs).toFixed(2)} cumecs)`,
            confidence: 0.91,
            reviewStatus: 'open',
            reviewerComment: '',
            recommendedAction: 'Upsize culvert vent dimensions or add additional cell(s) per IRC:SP:13.',
            updatedAt: now,
          });
        }
      }
    }
  }

  // R-PHYS-004 & R-PHYS-005 & R-PHYS-008: Geometric coupling (Curve radius, SSD, Superelevation)
  const speedP = bestParam('design_speed_kmph', ['design_report', 'main_report']);
  const speed = numVal(speedP);

  if (enabledRules.has('R-PHYS-004') && speedP && speed) {
    const radP = bestParam('minimum_curve_radius_m', ['design_report', 'drawings']);
    const rad = numVal(radP);
    if (radP && rad !== null) {
      const rMin = computeMinCurveRadiusM(speed);
      if (rad < rMin) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-PHYS-004',
          ruleName: 'Horizontal Curve Radius vs Design Speed Coupling',
          severity: 'critical',
          category: 'technical_physics',
          title: `Minimum curve radius (${rad} m) violates IRC minimum (${rMin} m) for ${speed} km/h`,
          description: `For Design Speed V = ${speed} km/h (e_max = 7%, f = 0.15), IRC requires R_min >= ${rMin} m, whereas DPR specifies ${rad} m.`,
          whyItMatters: 'Sub-standard horizontal curves at highway speeds cause skidding and high-severity run-off-road crashes.',
          applicableReference: 'IRC:73 / IRC:SP:84 Clause 2.9',
          chainageStartKm: radP.chainageStartKm,
          chainageEndKm: radP.chainageEndKm,
          evidence: [paramToEvidence(speedP), paramToEvidence(radP)],
          formulaTrace: `R_min = ${speed}^2 / (127 * (0.07 + 0.15)) = ${rMin} m > Provided ${rad} m`,
          confidence: 0.94,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Increase horizontal curve radius to >= R_min or document speed-restricted curve with RSA mitigation.',
          updatedAt: now,
        });
      }
    }
  }

  if (enabledRules.has('R-PHYS-005') && speedP && speed) {
    const ssdP = bestParam('stopping_sight_distance_m', ['design_report']);
    const ssd = numVal(ssdP);
    if (ssdP && ssd !== null) {
      const reqSsd = computeRequiredSsdM(speed);
      if (ssd < reqSsd) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-PHYS-005',
          ruleName: 'Stopping Sight Distance Adequacy Check',
          severity: 'major',
          category: 'technical_physics',
          title: `Provided SSD (${ssd} m) is below IRC requirement (${reqSsd} m) for ${speed} km/h`,
          description: `At Design Speed ${speed} km/h (t=2.5s, f=0.35), required SSD = ${reqSsd} m, whereas Design Report states ${ssd} m.`,
          whyItMatters: 'Inadequate stopping sight distance prevents drivers from braking safely before obstacles.',
          applicableReference: 'IRC:73 / IRC:SP:84 Sight Distance',
          chainageStartKm: ssdP.chainageStartKm,
          chainageEndKm: ssdP.chainageEndKm,
          evidence: [paramToEvidence(speedP), paramToEvidence(ssdP)],
          formulaTrace: `SSD_req = 0.278*${speed}*2.5 + ${speed}^2/(254*0.35) = ${reqSsd} m > ${ssd} m`,
          confidence: 0.92,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Recompute vertical crest K-values and horizontal setback distances to provide full SSD.',
          updatedAt: now,
        });
      }
    }
  }

  // R-PHYS-006: VUP / Structure Vertical Clearance >= 5.5 m
  if (enabledRules.has('R-PHYS-006')) {
    const clearances = getParams('vertical_clearance_m');
    const badClearances = clearances.filter((c) => {
      const v = numVal(c);
      return v !== null && v < 5.5;
    });
    for (const bc of badClearances) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-PHYS-006',
        ruleName: 'VUP / Structure Vertical Clearance Minimum',
        severity: 'critical',
        category: 'technical_physics',
        title: `Vertical clearance (${bc.normalizedValue} m) below mandatory 5.5 m minimum`,
        description: `${bc.sourceFileName} (p.${bc.sourcePage}) states vertical clearance of ${bc.normalizedValue} m, violating the 5.5 m NHAI/IRC:SP:84 standard for VUPs/Flyovers.`,
        whyItMatters: 'Sub-5.5 m headroom causes heavy freight vehicle bridge strikes and severe traffic bottlenecks.',
        applicableReference: 'IRC:SP:84 / IRC:SP:87 Clause 2.10',
        chainageStartKm: bc.chainageStartKm,
        chainageEndKm: bc.chainageEndKm,
        evidence: [paramToEvidence(bc)],
        formulaTrace: `Provided ${bc.normalizedValue} m < Mandatory 5.50 m`,
        confidence: bc.confidence,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Raise deck soffit or depress cross-road FRL to achieve >= 5.5 m clear headroom.',
        updatedAt: now,
      });
    }
  }

  // R-PHYS-007: Subgrade CBR < 8% check
  if (enabledRules.has('R-PHYS-007')) {
    const cbrList = getParams('subgrade_cbr_percent');
    const lowCbr = cbrList.find((c) => {
      const v = numVal(c);
      return v !== null && v < 8.0;
    });
    if (lowCbr) {
      const hasStabilization = /stabiliz|borrow\s+soil|borrow\s+earth|subgrade_borrow|imported\s+soil|lime\s+treat|cement\s+treat/i.test(
        allTextLower
      );
      if (!hasStabilization) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: 'R-PHYS-007',
          ruleName: 'Subgrade CBR Adequacy & Stabilization Check',
          severity: 'major',
          category: 'technical_physics',
          title: `Low subgrade CBR (${lowCbr.normalizedValue}%) without documented stabilization/borrow replacement`,
          description: `${lowCbr.sourceFileName} (p.${lowCbr.sourcePage}) reports subgrade CBR of ${lowCbr.normalizedValue}% (< 8% threshold), with no stabilization or selected borrow earth specification detected.`,
          whyItMatters: 'Weak subgrades without improvement require thicker crusts and risk early structural distress.',
          applicableReference: 'IRC:37-2018 / MoRTH Clause 305',
          chainageStartKm: lowCbr.chainageStartKm,
          chainageEndKm: lowCbr.chainageEndKm,
          evidence: [paramToEvidence(lowCbr)],
          formulaTrace: `CBR ${lowCbr.normalizedValue}% < 8.0% NH benchmark; Stabilization item missing`,
          confidence: lowCbr.confidence,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: 'Specify 500 mm selected borrow subgrade (CBR >= 8%) or chemical stabilization in Design Report and BOQ.',
          updatedAt: now,
        });
      }
    }
  }

  // R-PHYS-008: Superelevation <= 7%
  if (enabledRules.has('R-PHYS-008')) {
    const supP = bestParam('superelevation_percent');
    const sup = numVal(supP);
    if (supP && sup !== null && sup > 7.0) {
      findings.push({
        findingId: makeFindingId(),
        projectId: project.projectId,
        ruleId: 'R-PHYS-008',
        ruleName: 'Maximum Superelevation Limit Check',
        severity: 'major',
        category: 'technical_physics',
        title: `Superelevation (${sup}%) exceeds IRC maximum 7.0%`,
        description: `Stated superelevation of ${sup}% in ${supP.sourceFileName} (p.${supP.sourcePage}) exceeds the 7.0% IRC limit.`,
        whyItMatters: 'Excessive cross-slope causes slow-moving heavy trucks to overturn or slide inward.',
        applicableReference: 'IRC:73 / IRC:SP:84',
        chainageStartKm: supP.chainageStartKm,
        chainageEndKm: supP.chainageEndKm,
        evidence: [paramToEvidence(supP)],
        formulaTrace: `${sup}% > 7.0% max`,
        confidence: supP.confidence,
        reviewStatus: 'open',
        reviewerComment: '',
        recommendedAction: 'Cap superelevation at 7.0% (5.0% in built-up stretches) and widen horizontal curve radius.',
        updatedAt: now,
      });
    }
  }

  // =========================================================================
  // 5. CUSTOM YAML / JSON USER RULES
  // =========================================================================
  for (const cr of rules.filter((r) => r.isCustom && r.enabled)) {
    const cfg = (cr.config ?? {}) as {
      parameterKey?: string;
      operator?: 'gt' | 'lt' | 'eq' | 'gte' | 'lte';
      threshold?: number;
    };
    if (!cfg.parameterKey || cfg.threshold === undefined || !cfg.operator) continue;
    const matches = getParams(cfg.parameterKey);
    for (const p of matches) {
      const v = numVal(p);
      if (v === null) continue;
      let violated = false;
      if (cfg.operator === 'lt' && !(v < cfg.threshold)) violated = true;
      if (cfg.operator === 'gt' && !(v > cfg.threshold)) violated = true;
      if (cfg.operator === 'lte' && !(v <= cfg.threshold)) violated = true;
      if (cfg.operator === 'gte' && !(v >= cfg.threshold)) violated = true;
      if (cfg.operator === 'eq' && v !== cfg.threshold) violated = true;
      if (violated) {
        findings.push({
          findingId: makeFindingId(),
          projectId: project.projectId,
          ruleId: cr.ruleId,
          ruleName: cr.ruleName,
          severity: cr.severity,
          category: cr.category,
          title: `${cr.ruleName}: ${p.parameterKey} = ${v}`,
          description: `${cr.failureMessage} (Extracted ${v} ${p.normalizedUnit ?? ''} in ${p.sourceFileName} p.${p.sourcePage}).`,
          whyItMatters: cr.logic,
          applicableReference: cr.reference ?? 'Custom Project Rule',
          chainageStartKm: p.chainageStartKm,
          chainageEndKm: p.chainageEndKm,
          evidence: [paramToEvidence(p)],
          formulaTrace: `Custom Check: ${v} expected ${cfg.operator} ${cfg.threshold}`,
          confidence: p.confidence,
          reviewStatus: 'open',
          reviewerComment: '',
          recommendedAction: cr.recommendation,
          updatedAt: now,
        });
      }
    }
  }

  // =========================================================================
  // 6. ZERO-HALLUCINATION GATE + 1D LINEAR CHAINAGE CORRIDOR TWIN
  // =========================================================================
  const verifiedFindings = findings.filter((f) => f.evidence && f.evidence.length > 0);

  const sKm = numVal(startCh) ?? project.startChainageKm ?? 0;
  const eKm = numVal(endCh) ?? project.endChainageKm ?? 42.5;
  const corridorSpan = Math.max(1, eKm - sKm);
  const bucketCount = 5;
  const step = corridorSpan / bucketCount;
  const chainageCorridor: ChainageSegmentSummary[] = [];

  for (let i = 0; i < bucketCount; i++) {
    const segStart = Number((sKm + i * step).toFixed(2));
    const segEnd = Number((sKm + (i + 1) * step).toFixed(2));
    const segFindings = verifiedFindings.filter((f) => {
      if (f.chainageStartKm === null) return false;
      const fEnd = f.chainageEndKm ?? f.chainageStartKm;
      return f.chainageStartKm <= segEnd && fEnd >= segStart;
    });

    const segSources: ChainageSegmentSummary['sources'] = documents.slice(0, 5).map((d) => {
      const docFindings = segFindings.filter((f) => f.evidence.some((e) => e.fileName === d.fileName));
      const docParams = parameters.filter(
        (p) =>
          p.sourceDocumentId === d.documentId &&
          (p.chainageStartKm === null || (p.chainageStartKm <= segEnd && (p.chainageEndKm ?? p.chainageStartKm) >= segStart))
      );
      return {
        docType: d.documentType,
        fileName: d.fileName,
        page: docParams[0]?.sourcePage ?? 1,
        details:
          docFindings.length > 0
            ? `${docFindings.length} conflict(s): ${docFindings[0].title}`
            : docParams.length > 0
              ? `${docParams.length} parameter(s) verified`
              : 'Corridor covered',
        status: docFindings.length > 0 ? 'conflict' : 'ok',
      };
    });

    chainageCorridor.push({
      startKm: segStart,
      endKm: segEnd,
      label: `${formatChainageKm(segStart)} – ${formatChainageKm(segEnd)}`,
      sources: segSources,
    });
  }

  return {
    findings: verifiedFindings,
    checklist,
    completenessScore,
    rulesExecuted: enabledRules.size,
    chainageCorridor,
  };
}
