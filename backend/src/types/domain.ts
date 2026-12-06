export type ProjectType =
  | 'two_laning'
  | 'four_laning'
  | 'six_laning'
  | 'expressway'
  | 'bridge'
  | 'mixed';

export type DocumentType =
  | 'main_report'
  | 'design_report'
  | 'drainage_report'
  | 'structures_report'
  | 'materials_report'
  | 'traffic_report'
  | 'boq'
  | 'drawings'
  | 'environment_report'
  | 'land_acquisition'
  | 'annexure'
  | 'checklist'
  | 'unknown';

export type Severity = 'critical' | 'major' | 'moderate' | 'minor' | 'informational';

export type ReviewStatus =
  | 'open'
  | 'accepted'
  | 'edited'
  | 'rejected'
  | 'needs_clarification'
  | 'resolved';

export type ExtractionMethod =
  | 'table_extraction'
  | 'regex_rule'
  | 'drawing_ocr'
  | 'spreadsheet_cell'
  | 'llm_assisted';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
}

export interface ProjectRecord {
  projectId: string;
  projectName: string;
  projectType: ProjectType;
  state: string;
  nhNumber: string;
  startChainageKm: number | null;
  endChainageKm: number | null;
  designSpeedKmph: number | null;
  numberOfLanes: number | null;
  pavementType: string;
  applicableStandards: string[];
  tolerances: ToleranceConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ToleranceConfig {
  chainageKm: number;
  pavementThicknessMm: number;
  laneWidthM: number;
  trafficPercent: number;
  dischargePercent: number;
  boqAmountPercent: number;
  boqVolumePercent: number;
  costPercent: number;
}

export interface DocumentRecord {
  documentId: string;
  projectId: string;
  fileName: string;
  storedPath: string;
  mimeType: string;
  sha256: string;
  documentType: DocumentType;
  classificationConfidence: number;
  classificationSignals: string[];
  needsReview: boolean;
  pageCount: number;
  isScanned: boolean;
  ocrRequired: boolean;
  revision: string | null;
  uploadedAt: string;
}

export interface TextLine {
  text: string;
  y: number;
  x: number;
  bbox: BoundingBox;
}

export interface ParsedTable {
  tableId: string;
  documentId: string;
  pageNumber: number;
  caption: string;
  headers: string[];
  rows: string[][];
}

export interface PageRecord {
  pageId: string;
  documentId: string;
  pageNumber: number;
  sectionPath: string;
  text: string;
  lines: TextLine[];
  tables: ParsedTable[];
  hasTable: boolean;
  hasFigure: boolean;
  ocrConfidence: number;
  pageWidth: number;
  pageHeight: number;
}

export interface ExtractedParameter {
  parameterId: string;
  projectId: string;
  parameterKey: string;
  category: string;
  value: number | string;
  unit: string | null;
  normalizedValue: number | string;
  normalizedUnit: string | null;
  chainageStartKm: number | null;
  chainageEndKm: number | null;
  sourceDocumentId: string;
  sourceFileName: string;
  sourceDocType: DocumentType;
  sourcePage: number;
  sourceSection: string;
  sourceTableId: string | null;
  sourceText: string;
  bbox: BoundingBox | null;
  extractionMethod: ExtractionMethod;
  confidence: number;
  status: 'extracted' | 'needs_review' | 'confirmed' | 'conflict';
}

export interface BOQItem {
  itemId: string;
  projectId: string;
  documentId: string;
  fileName: string;
  pageNumber: number;
  itemCode: string;
  description: string;
  layerTag: string | null;
  thicknessMm: number | null;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
  computedAmount: number;
  sourceText: string;
  bbox: BoundingBox | null;
}

export interface EvidenceItem {
  documentId: string;
  fileName: string;
  docType: DocumentType;
  page: number;
  section: string;
  tableId: string | null;
  extractedValue: string;
  snippet: string;
  bbox: BoundingBox | null;
  chainageRange?: string;
}

export interface Finding {
  findingId: string;
  projectId: string;
  ruleId: string;
  ruleName: string;
  severity: Severity;
  category: string;
  title: string;
  description: string;
  whyItMatters: string;
  applicableReference: string;
  chainageStartKm: number | null;
  chainageEndKm: number | null;
  evidence: EvidenceItem[];
  formulaTrace: string | null;
  confidence: number;
  reviewStatus: ReviewStatus;
  reviewerComment: string;
  recommendedAction: string;
  updatedAt: string;
}

export interface RuleDefinition {
  ruleId: string;
  ruleName: string;
  category: string;
  severity: Severity;
  reference?: string;
  logic: string;
  failureMessage: string;
  recommendation: string;
  enabled: boolean;
  isCustom?: boolean;
  config?: Record<string, unknown>;
}

export interface AuditLogEntry {
  auditId: string;
  projectId: string;
  eventType: string;
  actor: string;
  details: string;
  modelVersion: string;
  ruleVersion: string;
  createdAt: string;
}

export interface ChecklistItemResult {
  ruleId: string;
  itemName: string;
  category: string;
  status: 'present' | 'partial' | 'missing';
  severity: Severity;
  matchedDocuments: string[];
  details: string;
}

export interface ChainageSegmentSummary {
  startKm: number;
  endKm: number;
  label: string;
  sources: {
    docType: DocumentType;
    fileName: string;
    page: number;
    details: string;
    status: 'ok' | 'conflict' | 'missing';
  }[];
}
