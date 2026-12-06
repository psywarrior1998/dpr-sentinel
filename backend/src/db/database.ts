import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuditLogEntry,
  BOQItem,
  DocumentRecord,
  ExtractedParameter,
  Finding,
  PageRecord,
  ProjectRecord,
  RuleDefinition,
  ToleranceConfig,
} from '../types/domain.js';

export const DEFAULT_TOLERANCES: ToleranceConfig = {
  chainageKm: 0.05,
  pavementThicknessMm: 0,
  laneWidthM: 0.01,
  trafficPercent: 2.0,
  dischargePercent: 8.0,
  boqAmountPercent: 0.5,
  boqVolumePercent: 5.0,
  costPercent: 1.0,
};

export class DprDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        project_type TEXT NOT NULL,
        state TEXT NOT NULL,
        nh_number TEXT NOT NULL,
        start_chainage_km REAL,
        end_chainage_km REAL,
        design_speed_kmph REAL,
        number_of_lanes REAL,
        pavement_type TEXT NOT NULL,
        applicable_standards_json TEXT NOT NULL,
        tolerances_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        document_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        document_type TEXT NOT NULL,
        classification_confidence REAL NOT NULL,
        classification_signals_json TEXT NOT NULL,
        needs_review INTEGER NOT NULL,
        page_count INTEGER NOT NULL,
        is_scanned INTEGER NOT NULL,
        ocr_required INTEGER NOT NULL,
        revision TEXT,
        uploaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pages (
        page_id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        page_number INTEGER NOT NULL,
        section_path TEXT NOT NULL,
        text TEXT NOT NULL,
        lines_json TEXT NOT NULL,
        tables_json TEXT NOT NULL,
        has_table INTEGER NOT NULL,
        has_figure INTEGER NOT NULL,
        ocr_confidence REAL NOT NULL,
        page_width REAL NOT NULL,
        page_height REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS parameters (
        parameter_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parameter_key TEXT NOT NULL,
        category TEXT NOT NULL,
        value_json TEXT NOT NULL,
        unit TEXT,
        normalized_value_json TEXT NOT NULL,
        normalized_unit TEXT,
        chainage_start_km REAL,
        chainage_end_km REAL,
        source_document_id TEXT NOT NULL,
        source_file_name TEXT NOT NULL,
        source_doc_type TEXT NOT NULL,
        source_page INTEGER NOT NULL,
        source_section TEXT NOT NULL,
        source_table_id TEXT,
        source_text TEXT NOT NULL,
        bbox_json TEXT,
        extraction_method TEXT NOT NULL,
        confidence REAL NOT NULL,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS boq_items (
        item_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        page_number INTEGER NOT NULL,
        item_code TEXT NOT NULL,
        description TEXT NOT NULL,
        layer_tag TEXT,
        thickness_mm REAL,
        quantity REAL NOT NULL,
        unit TEXT NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL,
        computed_amount REAL NOT NULL,
        source_text TEXT NOT NULL,
        bbox_json TEXT
      );

      CREATE TABLE IF NOT EXISTS findings (
        finding_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        why_it_matters TEXT NOT NULL,
        applicable_reference TEXT NOT NULL,
        chainage_start_km REAL,
        chainage_end_km REAL,
        evidence_json TEXT NOT NULL,
        formula_trace TEXT,
        confidence REAL NOT NULL,
        review_status TEXT NOT NULL,
        reviewer_comment TEXT NOT NULL,
        recommended_action TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_rules (
        rule_id TEXT PRIMARY KEY,
        definition_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        details TEXT NOT NULL,
        model_version TEXT NOT NULL,
        rule_version TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  upsertProject(project: ProjectRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO projects (
        project_id, project_name, project_type, state, nh_number,
        start_chainage_km, end_chainage_km, design_speed_kmph, number_of_lanes,
        pavement_type, applicable_standards_json, tolerances_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET
        project_name = excluded.project_name,
        project_type = excluded.project_type,
        state = excluded.state,
        nh_number = excluded.nh_number,
        start_chainage_km = excluded.start_chainage_km,
        end_chainage_km = excluded.end_chainage_km,
        design_speed_kmph = excluded.design_speed_kmph,
        number_of_lanes = excluded.number_of_lanes,
        pavement_type = excluded.pavement_type,
        applicable_standards_json = excluded.applicable_standards_json,
        tolerances_json = excluded.tolerances_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      project.projectId,
      project.projectName,
      project.projectType,
      project.state,
      project.nhNumber,
      project.startChainageKm,
      project.endChainageKm,
      project.designSpeedKmph,
      project.numberOfLanes,
      project.pavementType,
      JSON.stringify(project.applicableStandards),
      JSON.stringify(project.tolerances),
      project.createdAt,
      project.updatedAt
    );
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.mapProject(r));
  }

  getProject(projectId: string): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE project_id = ?').get(projectId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProject(row) : null;
  }

  deleteProject(projectId: string): void {
    this.db.prepare('DELETE FROM audit_logs WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM findings WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM boq_items WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM parameters WHERE project_id = ?').run(projectId);
    this.db
      .prepare('DELETE FROM pages WHERE document_id IN (SELECT document_id FROM documents WHERE project_id = ?)')
      .run(projectId);
    this.db.prepare('DELETE FROM documents WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM projects WHERE project_id = ?').run(projectId);
  }

  insertDocument(doc: DocumentRecord): void {
    this.db
      .prepare(`
      INSERT INTO documents (
        document_id, project_id, file_name, stored_path, mime_type, sha256,
        document_type, classification_confidence, classification_signals_json,
        needs_review, page_count, is_scanned, ocr_required, revision, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET
        document_type = excluded.document_type,
        classification_confidence = excluded.classification_confidence,
        needs_review = excluded.needs_review
    `)
      .run(
        doc.documentId,
        doc.projectId,
        doc.fileName,
        doc.storedPath,
        doc.mimeType,
        doc.sha256,
        doc.documentType,
        doc.classificationConfidence,
        JSON.stringify(doc.classificationSignals),
        doc.needsReview ? 1 : 0,
        doc.pageCount,
        doc.isScanned ? 1 : 0,
        doc.ocrRequired ? 1 : 0,
        doc.revision,
        doc.uploadedAt
      );
  }

  updateDocumentType(documentId: string, documentType: string): void {
    this.db
      .prepare('UPDATE documents SET document_type = ?, needs_review = 0, classification_confidence = 1.0 WHERE document_id = ?')
      .run(documentType, documentId);
  }

  listDocuments(projectId: string): DocumentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM documents WHERE project_id = ? ORDER BY uploaded_at ASC')
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      documentId: String(r.document_id),
      projectId: String(r.project_id),
      fileName: String(r.file_name),
      storedPath: String(r.stored_path),
      mimeType: String(r.mime_type),
      sha256: String(r.sha256),
      documentType: String(r.document_type) as DocumentRecord['documentType'],
      classificationConfidence: Number(r.classification_confidence),
      classificationSignals: JSON.parse(String(r.classification_signals_json)),
      needsReview: Boolean(r.needs_review),
      pageCount: Number(r.page_count),
      isScanned: Boolean(r.is_scanned),
      ocrRequired: Boolean(r.ocr_required),
      revision: r.revision ? String(r.revision) : null,
      uploadedAt: String(r.uploaded_at),
    }));
  }

  getDocument(documentId: string): DocumentRecord | null {
    const r = this.db.prepare('SELECT * FROM documents WHERE document_id = ?').get(documentId) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      documentId: String(r.document_id),
      projectId: String(r.project_id),
      fileName: String(r.file_name),
      storedPath: String(r.stored_path),
      mimeType: String(r.mime_type),
      sha256: String(r.sha256),
      documentType: String(r.document_type) as DocumentRecord['documentType'],
      classificationConfidence: Number(r.classification_confidence),
      classificationSignals: JSON.parse(String(r.classification_signals_json)),
      needsReview: Boolean(r.needs_review),
      pageCount: Number(r.page_count),
      isScanned: Boolean(r.is_scanned),
      ocrRequired: Boolean(r.ocr_required),
      revision: r.revision ? String(r.revision) : null,
      uploadedAt: String(r.uploaded_at),
    };
  }

  insertPages(pages: PageRecord[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO pages (
        page_id, document_id, page_number, section_path, text,
        lines_json, tables_json, has_table, has_figure, ocr_confidence, page_width, page_height
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of pages) {
      stmt.run(
        p.pageId,
        p.documentId,
        p.pageNumber,
        p.sectionPath,
        p.text,
        JSON.stringify(p.lines),
        JSON.stringify(p.tables),
        p.hasTable ? 1 : 0,
        p.hasFigure ? 1 : 0,
        p.ocrConfidence,
        p.pageWidth,
        p.pageHeight
      );
    }
  }

  listPagesForProject(projectId: string): PageRecord[] {
    const rows = this.db
      .prepare(`
      SELECT p.* FROM pages p
      JOIN documents d ON d.document_id = p.document_id
      WHERE d.project_id = ?
      ORDER BY p.document_id, p.page_number ASC
    `)
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => this.mapPage(r));
  }

  getPage(documentId: string, pageNumber: number): PageRecord | null {
    const r = this.db
      .prepare('SELECT * FROM pages WHERE document_id = ? AND page_number = ?')
      .get(documentId, pageNumber) as Record<string, unknown> | undefined;
    return r ? this.mapPage(r) : null;
  }

  replaceParameters(projectId: string, params: ExtractedParameter[]): void {
    this.db.prepare('DELETE FROM parameters WHERE project_id = ?').run(projectId);
    const stmt = this.db.prepare(`
      INSERT INTO parameters (
        parameter_id, project_id, parameter_key, category, value_json, unit,
        normalized_value_json, normalized_unit, chainage_start_km, chainage_end_km,
        source_document_id, source_file_name, source_doc_type, source_page, source_section,
        source_table_id, source_text, bbox_json, extraction_method, confidence, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of params) {
      stmt.run(
        p.parameterId,
        p.projectId,
        p.parameterKey,
        p.category,
        JSON.stringify(p.value),
        p.unit,
        JSON.stringify(p.normalizedValue),
        p.normalizedUnit,
        p.chainageStartKm,
        p.chainageEndKm,
        p.sourceDocumentId,
        p.sourceFileName,
        p.sourceDocType,
        p.sourcePage,
        p.sourceSection,
        p.sourceTableId,
        p.sourceText,
        p.bbox ? JSON.stringify(p.bbox) : null,
        p.extractionMethod,
        p.confidence,
        p.status
      );
    }
  }

  listParameters(projectId: string): ExtractedParameter[] {
    const rows = this.db
      .prepare('SELECT * FROM parameters WHERE project_id = ? ORDER BY parameter_key, source_doc_type, source_page')
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      parameterId: String(r.parameter_id),
      projectId: String(r.project_id),
      parameterKey: String(r.parameter_key),
      category: String(r.category),
      value: JSON.parse(String(r.value_json)),
      unit: r.unit ? String(r.unit) : null,
      normalizedValue: JSON.parse(String(r.normalized_value_json)),
      normalizedUnit: r.normalized_unit ? String(r.normalized_unit) : null,
      chainageStartKm: r.chainage_start_km !== null ? Number(r.chainage_start_km) : null,
      chainageEndKm: r.chainage_end_km !== null ? Number(r.chainage_end_km) : null,
      sourceDocumentId: String(r.source_document_id),
      sourceFileName: String(r.source_file_name),
      sourceDocType: String(r.source_doc_type) as ExtractedParameter['sourceDocType'],
      sourcePage: Number(r.source_page),
      sourceSection: String(r.source_section),
      sourceTableId: r.source_table_id ? String(r.source_table_id) : null,
      sourceText: String(r.source_text),
      bbox: r.bbox_json ? JSON.parse(String(r.bbox_json)) : null,
      extractionMethod: String(r.extraction_method) as ExtractedParameter['extractionMethod'],
      confidence: Number(r.confidence),
      status: String(r.status) as ExtractedParameter['status'],
    }));
  }

  replaceBoqItems(projectId: string, items: BOQItem[]): void {
    this.db.prepare('DELETE FROM boq_items WHERE project_id = ?').run(projectId);
    const stmt = this.db.prepare(`
      INSERT INTO boq_items (
        item_id, project_id, document_id, file_name, page_number, item_code,
        description, layer_tag, thickness_mm, quantity, unit, rate, amount,
        computed_amount, source_text, bbox_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      stmt.run(
        item.itemId,
        item.projectId,
        item.documentId,
        item.fileName,
        item.pageNumber,
        item.itemCode,
        item.description,
        item.layerTag,
        item.thicknessMm,
        item.quantity,
        item.unit,
        item.rate,
        item.amount,
        item.computedAmount,
        item.sourceText,
        item.bbox ? JSON.stringify(item.bbox) : null
      );
    }
  }

  listBoqItems(projectId: string): BOQItem[] {
    const rows = this.db
      .prepare('SELECT * FROM boq_items WHERE project_id = ? ORDER BY page_number, item_code')
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      itemId: String(r.item_id),
      projectId: String(r.project_id),
      documentId: String(r.document_id),
      fileName: String(r.file_name),
      pageNumber: Number(r.page_number),
      itemCode: String(r.item_code),
      description: String(r.description),
      layerTag: r.layer_tag ? String(r.layer_tag) : null,
      thicknessMm: r.thickness_mm !== null ? Number(r.thickness_mm) : null,
      quantity: Number(r.quantity),
      unit: String(r.unit),
      rate: Number(r.rate),
      amount: Number(r.amount),
      computedAmount: Number(r.computed_amount),
      sourceText: String(r.source_text),
      bbox: r.bbox_json ? JSON.parse(String(r.bbox_json)) : null,
    }));
  }

  replaceFindings(projectId: string, findings: Finding[]): void {
    const existing = this.listFindings(projectId);
    const existingByKey = new Map<string, Finding>();
    for (const f of existing) {
      existingByKey.set(`${f.ruleId}::${f.title}`, f);
    }

    this.db.prepare('DELETE FROM findings WHERE project_id = ?').run(projectId);
    const stmt = this.db.prepare(`
      INSERT INTO findings (
        finding_id, project_id, rule_id, rule_name, severity, category, title,
        description, why_it_matters, applicable_reference, chainage_start_km,
        chainage_end_km, evidence_json, formula_trace, confidence, review_status,
        reviewer_comment, recommended_action, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const f of findings) {
      const prev = existingByKey.get(`${f.ruleId}::${f.title}`);
      stmt.run(
        f.findingId,
        f.projectId,
        f.ruleId,
        f.ruleName,
        f.severity,
        f.category,
        f.title,
        f.description,
        f.whyItMatters,
        f.applicableReference,
        f.chainageStartKm,
        f.chainageEndKm,
        JSON.stringify(f.evidence),
        f.formulaTrace,
        f.confidence,
        prev ? prev.reviewStatus : f.reviewStatus,
        prev ? prev.reviewerComment : f.reviewerComment,
        f.recommendedAction,
        f.updatedAt
      );
    }
  }

  listFindings(projectId: string): Finding[] {
    const rows = this.db
      .prepare('SELECT * FROM findings WHERE project_id = ?')
      .all(projectId) as Record<string, unknown>[];
    const order: Record<string, number> = {
      critical: 0,
      major: 1,
      moderate: 2,
      minor: 3,
      informational: 4,
    };
    return rows
      .map((r) => ({
        findingId: String(r.finding_id),
        projectId: String(r.project_id),
        ruleId: String(r.rule_id),
        ruleName: String(r.rule_name),
        severity: String(r.severity) as Finding['severity'],
        category: String(r.category),
        title: String(r.title),
        description: String(r.description),
        whyItMatters: String(r.why_it_matters),
        applicableReference: String(r.applicable_reference),
        chainageStartKm: r.chainage_start_km !== null ? Number(r.chainage_start_km) : null,
        chainageEndKm: r.chainage_end_km !== null ? Number(r.chainage_end_km) : null,
        evidence: JSON.parse(String(r.evidence_json)),
        formulaTrace: r.formula_trace ? String(r.formula_trace) : null,
        confidence: Number(r.confidence),
        reviewStatus: String(r.review_status) as Finding['reviewStatus'],
        reviewerComment: String(r.reviewer_comment),
        recommendedAction: String(r.recommended_action),
        updatedAt: String(r.updated_at),
      }))
      .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  }

  updateFindingReview(
    findingId: string,
    updates: Partial<Pick<Finding, 'reviewStatus' | 'reviewerComment' | 'description' | 'recommendedAction'>>
  ): Finding | null {
    const row = this.db.prepare('SELECT * FROM findings WHERE finding_id = ?').get(findingId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(`
      UPDATE findings SET
        review_status = COALESCE(?, review_status),
        reviewer_comment = COALESCE(?, reviewer_comment),
        description = COALESCE(?, description),
        recommended_action = COALESCE(?, recommended_action),
        updated_at = ?
      WHERE finding_id = ?
    `)
      .run(
        updates.reviewStatus ?? null,
        updates.reviewerComment ?? null,
        updates.description ?? null,
        updates.recommendedAction ?? null,
        now,
        findingId
      );
    const updated = this.listFindings(String(row.project_id)).find((f) => f.findingId === findingId);
    return updated ?? null;
  }

  upsertCustomRule(rule: RuleDefinition): void {
    this.db
      .prepare(`
      INSERT INTO custom_rules (rule_id, definition_json, enabled)
      VALUES (?, ?, ?)
      ON CONFLICT(rule_id) DO UPDATE SET
        definition_json = excluded.definition_json,
        enabled = excluded.enabled
    `)
      .run(rule.ruleId, JSON.stringify(rule), rule.enabled ? 1 : 0);
  }

  listCustomRules(): RuleDefinition[] {
    const rows = this.db.prepare('SELECT * FROM custom_rules').all() as Record<string, unknown>[];
    return rows.map((r) => JSON.parse(String(r.definition_json)) as RuleDefinition);
  }

  addAuditLog(entry: AuditLogEntry): void {
    this.db
      .prepare(`
      INSERT INTO audit_logs (
        audit_id, project_id, event_type, actor, details, model_version, rule_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
      .run(
        entry.auditId,
        entry.projectId,
        entry.eventType,
        entry.actor,
        entry.details,
        entry.modelVersion,
        entry.ruleVersion,
        entry.createdAt
      );
  }

  listAuditLogs(projectId: string): AuditLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs WHERE project_id = ? ORDER BY created_at DESC LIMIT 200')
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      auditId: String(r.audit_id),
      projectId: String(r.project_id),
      eventType: String(r.event_type),
      actor: String(r.actor),
      details: String(r.details),
      modelVersion: String(r.model_version),
      ruleVersion: String(r.rule_version),
      createdAt: String(r.created_at),
    }));
  }

  private mapProject(r: Record<string, unknown>): ProjectRecord {
    return {
      projectId: String(r.project_id),
      projectName: String(r.project_name),
      projectType: String(r.project_type) as ProjectRecord['projectType'],
      state: String(r.state),
      nhNumber: String(r.nh_number),
      startChainageKm: r.start_chainage_km !== null ? Number(r.start_chainage_km) : null,
      endChainageKm: r.end_chainage_km !== null ? Number(r.end_chainage_km) : null,
      designSpeedKmph: r.design_speed_kmph !== null ? Number(r.design_speed_kmph) : null,
      numberOfLanes: r.number_of_lanes !== null ? Number(r.number_of_lanes) : null,
      pavementType: String(r.pavement_type),
      applicableStandards: JSON.parse(String(r.applicable_standards_json)),
      tolerances: JSON.parse(String(r.tolerances_json)),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  private mapPage(r: Record<string, unknown>): PageRecord {
    return {
      pageId: String(r.page_id),
      documentId: String(r.document_id),
      pageNumber: Number(r.page_number),
      sectionPath: String(r.section_path),
      text: String(r.text),
      lines: JSON.parse(String(r.lines_json)),
      tables: JSON.parse(String(r.tables_json)),
      hasTable: Boolean(r.has_table),
      hasFigure: Boolean(r.has_figure),
      ocrConfidence: Number(r.ocr_confidence),
      pageWidth: Number(r.page_width),
      pageHeight: Number(r.page_height),
    };
  }
}
