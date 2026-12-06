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
  projectType: string;
  state: string;
  nhNumber: string;
  startChainageKm: number | null;
  endChainageKm: number | null;
  designSpeedKmph: number | null;
  numberOfLanes: number | null;
  pavementType: string;
  applicableStandards: string[];
  tolerances: {
    chainageKm: number;
    pavementThicknessMm: number;
    laneWidthM: number;
    trafficPercent: number;
    dischargePercent: number;
    boqAmountPercent: number;
    boqVolumePercent: number;
    costPercent: number;
  };
}

export interface DocumentRecord {
  documentId: string;
  projectId: string;
  fileName: string;
  mimeType: string;
  sha256: string;
  documentType: string;
  classificationConfidence: number;
  classificationSignals: string[];
  needsReview: boolean;
  pageCount: number;
  isScanned: boolean;
  ocrRequired: boolean;
  revision: string | null;
  uploadedAt: string;
}

export interface ExtractedParameter {
  parameterId: string;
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
  sourceDocType: string;
  sourcePage: number;
  sourceSection: string;
  sourceTableId: string | null;
  sourceText: string;
  bbox: BoundingBox | null;
  extractionMethod: string;
  confidence: number;
  status: string;
}

export interface BOQItem {
  itemId: string;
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
}

export interface EvidenceItem {
  documentId: string;
  fileName: string;
  docType: string;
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
  severity: 'critical' | 'major' | 'moderate' | 'minor' | 'informational';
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
  reviewStatus: 'open' | 'accepted' | 'edited' | 'rejected' | 'needs_clarification' | 'resolved';
  reviewerComment: string;
  recommendedAction: string;
  updatedAt: string;
}

export interface ChecklistItemResult {
  ruleId: string;
  itemName: string;
  category: string;
  status: 'present' | 'partial' | 'missing';
  severity: string;
  matchedDocuments: string[];
  details: string;
}

export interface ChainageSegmentSummary {
  startKm: number;
  endKm: number;
  label: string;
  sources: Array<{
    docType: string;
    fileName: string;
    page: number;
    details: string;
    status: 'ok' | 'conflict' | 'missing';
  }>;
}

export interface AuditLogEntry {
  auditId: string;
  eventType: string;
  actor: string;
  details: string;
  modelVersion: string;
  ruleVersion: string;
  createdAt: string;
}

export interface ProjectBundle {
  project: ProjectRecord;
  documents: DocumentRecord[];
  parameters: ExtractedParameter[];
  boqItems: BOQItem[];
  findings: Finding[];
  auditLogs: AuditLogEntry[];
  totalPages: number;
  checklist: ChecklistItemResult[];
  completenessScore: number;
  rulesExecuted: number;
  chainageCorridor: ChainageSegmentSummary[];
  processingMs: number;
  llmMode: string;
}
