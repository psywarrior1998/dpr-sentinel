import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { DEFAULT_TOLERANCES, DprDatabase } from './db/database.js';
import { extractFromDocuments } from './extraction/parameterExtractor.js';
import { classifyDocument } from './ingestion/classifier.js';
import { parseImageWithOcr } from './ingestion/ocrFallback.js';
import { isSupportedImage, parsePdfDocument } from './ingestion/pdfParser.js';
import { parseSpreadsheetDocument } from './ingestion/spreadsheetParser.js';
import { polishObservationsWithLlm, type LlmConfig } from './llm/llmAdvisor.js';
import { executeValidationEngine, type RuleExecutionOutput } from './rules/ruleEngine.js';
import { loadRuleDefinitions } from './rules/ruleLoader.js';
import {
  generateCsvObservations,
  generateHtmlDossier,
  generatePdfDossier,
} from './export/dossierExporter.js';
import type {
  DocumentRecord,
  PageRecord,
  ProjectRecord,
  ProjectType,
  RuleDefinition,
} from './types/domain.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const RULES_DIR = path.join(ROOT_DIR, 'rules');
const SAMPLE_DPR_DIR = path.join(ROOT_DIR, 'sample_dpr');
const NHAI_REAL_DIR = path.join(ROOT_DIR, 'nhai_reference_data');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DprDatabase(path.join(DATA_DIR, 'dpr_sentinel.db'));

// In-memory cache of latest evaluation metadata (checklist, corridor, latency)
const projectRunMeta = new Map<
  string,
  {
    checklist: RuleExecutionOutput['checklist'];
    completenessScore: number;
    rulesExecuted: number;
    chainageCorridor: RuleExecutionOutput['chainageCorridor'];
    processingMs: number;
    llmMode: string;
  }
>();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  },
});
const upload = multer({ storage });

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function ingestSingleFile(
  projectId: string,
  filePath: string,
  originalName: string,
  mimeType: string
): Promise<DocumentRecord> {
  const docId = `DOC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const hash = sha256File(filePath);
  const ext = path.extname(originalName).toLowerCase();

  let pages: PageRecord[] = [];
  let pageCount = 0;
  let isScanned = false;
  let ocrRequired = false;
  let revision: string | null = null;

  if (ext === '.pdf') {
    const parsed = await parsePdfDocument(filePath, docId);
    pages = parsed.pages;
    pageCount = parsed.pageCount;
    isScanned = parsed.isScanned;
    ocrRequired = parsed.isScanned;
    revision = parsed.revision;
  } else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    const parsed = parseSpreadsheetDocument(filePath, docId);
    pages = parsed.pages;
    pageCount = parsed.pageCount;
  } else if (isSupportedImage(filePath)) {
    const parsed = await parseImageWithOcr(filePath, docId);
    pages = parsed.pages;
    pageCount = 1;
    isScanned = true;
    ocrRequired = true;
  } else {
    const text = fs.readFileSync(filePath, 'utf-8');
    pages = [
      {
        pageId: `${docId}-PG-0001`,
        documentId: docId,
        pageNumber: 1,
        sectionPath: 'Text Document',
        text,
        lines: text.split('\n').map((t, idx) => ({
          text: t,
          x: 36,
          y: 36 + idx * 16,
          bbox: { x: 36, y: 36 + idx * 16, width: 520, height: 15, pageWidth: 612, pageHeight: 792 },
        })),
        tables: [],
        hasTable: false,
        hasFigure: false,
        ocrConfidence: 1.0,
        pageWidth: 612,
        pageHeight: 792,
      },
    ];
    pageCount = 1;
  }

  const sampleText = pages
    .slice(0, 5)
    .map((p) => p.text)
    .join('\n');
  const cls = classifyDocument(originalName, sampleText);

  const docRecord: DocumentRecord = {
    documentId: docId,
    projectId,
    fileName: originalName,
    storedPath: filePath,
    mimeType,
    sha256: hash,
    documentType: cls.documentType,
    classificationConfidence: cls.confidence,
    classificationSignals: cls.signals,
    needsReview: cls.needsReview,
    pageCount,
    isScanned,
    ocrRequired,
    revision,
    uploadedAt: new Date().toISOString(),
  };

  db.insertDocument(docRecord);
  db.insertPages(pages);
  db.addAuditLog({
    auditId: `AUD-${crypto.randomUUID().slice(0, 8)}`,
    projectId,
    eventType: 'DOCUMENT_INGESTED',
    actor: 'system',
    details: `${originalName} (${pageCount} pages, classified as ${cls.documentType}, conf ${cls.confidence})`,
    modelVersion: 'deterministic-parser-v2',
    ruleVersion: '2.0.0',
    createdAt: new Date().toISOString(),
  });

  return docRecord;
}

export async function runProjectPipeline(
  projectId: string,
  llmConfig: LlmConfig = { enabled: false, provider: 'none', model: '' }
) {
  const startMs = Date.now();
  const project = db.getProject(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);

  const documents = db.listDocuments(projectId);
  const allPages = db.listPagesForProject(projectId);
  const pagesByDoc = new Map<string, PageRecord[]>();
  for (const p of allPages) {
    const arr = pagesByDoc.get(p.documentId) ?? [];
    arr.push(p);
    pagesByDoc.set(p.documentId, arr);
  }

  const { parameters, boqItems, chainageEvents } = extractFromDocuments(projectId, documents, pagesByDoc);
  db.replaceParameters(projectId, parameters);
  db.replaceBoqItems(projectId, boqItems);

  // Update project salient metadata if extracted
  const findBestNum = (key: string) => {
    const m = parameters.find((p) => p.parameterKey === key && typeof p.normalizedValue === 'number');
    return m ? Number(m.normalizedValue) : null;
  };
  const updatedProj: ProjectRecord = {
    ...project,
    startChainageKm: findBestNum('start_chainage_km') ?? project.startChainageKm,
    endChainageKm: findBestNum('end_chainage_km') ?? project.endChainageKm,
    designSpeedKmph: findBestNum('design_speed_kmph') ?? project.designSpeedKmph,
    numberOfLanes: findBestNum('number_of_lanes') ?? project.numberOfLanes,
    updatedAt: new Date().toISOString(),
  };
  db.upsertProject(updatedProj);

  const rules = loadRuleDefinitions(RULES_DIR, db.listCustomRules());
  const exec = executeValidationEngine(
    updatedProj,
    documents,
    allPages,
    parameters,
    boqItems,
    chainageEvents,
    rules
  );

  const llmOut = await polishObservationsWithLlm(exec.findings, llmConfig);
  db.replaceFindings(projectId, llmOut.findings);

  const processingMs = Date.now() - startMs;
  projectRunMeta.set(projectId, {
    checklist: exec.checklist,
    completenessScore: exec.completenessScore,
    rulesExecuted: exec.rulesExecuted,
    chainageCorridor: exec.chainageCorridor,
    processingMs,
    llmMode: llmOut.mode,
  });

  db.addAuditLog({
    auditId: `AUD-${crypto.randomUUID().slice(0, 8)}`,
    projectId,
    eventType: 'VALIDATION_COMPLETED',
    actor: 'rule-engine',
    details: `Executed ${exec.rulesExecuted} rules in ${processingMs}ms; ${parameters.length} params, ${boqItems.length} BOQ items, ${llmOut.findings.length} findings`,
    modelVersion: llmOut.mode,
    ruleVersion: '2.0.0',
    createdAt: new Date().toISOString(),
  });

  return buildProjectBundle(projectId);
}

function buildProjectBundle(projectId: string) {
  const project = db.getProject(projectId);
  if (!project) return null;
  const documents = db.listDocuments(projectId);
  const parameters = db.listParameters(projectId);
  const boqItems = db.listBoqItems(projectId);
  const findings = db.listFindings(projectId);
  const auditLogs = db.listAuditLogs(projectId);
  const pages = db.listPagesForProject(projectId);

  let meta = projectRunMeta.get(projectId);
  if (!meta && documents.length > 0) {
    const rules = loadRuleDefinitions(RULES_DIR, db.listCustomRules());
    const exec = executeValidationEngine(project, documents, pages, parameters, boqItems, [], rules);
    meta = {
      checklist: exec.checklist,
      completenessScore: exec.completenessScore,
      rulesExecuted: exec.rulesExecuted,
      chainageCorridor: exec.chainageCorridor,
      processingMs: 0,
      llmMode: 'deterministic-offline',
    };
    projectRunMeta.set(projectId, meta);
  }

  return {
    project,
    documents,
    parameters,
    boqItems,
    findings,
    auditLogs,
    totalPages: pages.length,
    checklist: meta?.checklist ?? [],
    completenessScore: meta?.completenessScore ?? 0,
    rulesExecuted: meta?.rulesExecuted ?? 0,
    chainageCorridor: meta?.chainageCorridor ?? [],
    processingMs: meta?.processingMs ?? 0,
    llmMode: meta?.llmMode ?? 'deterministic-offline',
  };
}

// =========================================================================
// REST API ENDPOINTS
// =========================================================================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'DPR Sentinel v2.0', timestamp: new Date().toISOString() });
});

app.get('/api/benchmark', (_req, res) => {
  const benchPath = path.join(ROOT_DIR, 'evaluation', 'latest_benchmark.json');
  if (!fs.existsSync(benchPath)) {
    return res.json({ benchmark: null });
  }
  const benchmark = JSON.parse(fs.readFileSync(benchPath, 'utf-8'));
  res.json({ benchmark });
});

app.get('/api/projects', (_req, res) => {
  res.json({ projects: db.listProjects() });
});

app.post('/api/projects', (req, res) => {
  const body = req.body as Partial<ProjectRecord>;
  const now = new Date().toISOString();
  const project: ProjectRecord = {
    projectId: `PRJ-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    projectName: body.projectName || 'NH-48 Four-Laning Project',
    projectType: (body.projectType as ProjectType) || 'four_laning',
    state: body.state || 'Maharashtra',
    nhNumber: body.nhNumber || 'NH-48',
    startChainageKm: body.startChainageKm ?? null,
    endChainageKm: body.endChainageKm ?? null,
    designSpeedKmph: body.designSpeedKmph ?? null,
    numberOfLanes: body.numberOfLanes ?? null,
    pavementType: body.pavementType || 'flexible',
    applicableStandards: body.applicableStandards ?? [
      'IRC:SP:84 (Four-Laning Manual)',
      'IRC:37-2018 (Flexible Pavement)',
      'MoRTH Specifications (5th Revision)',
    ],
    tolerances: { ...DEFAULT_TOLERANCES, ...(body.tolerances ?? {}) },
    createdAt: now,
    updatedAt: now,
  };
  db.upsertProject(project);
  res.status(201).json({ project });
});

app.get('/api/projects/:projectId', (req, res) => {
  const bundle = buildProjectBundle(req.params.projectId);
  if (!bundle) return res.status(404).json({ error: 'Project not found' });
  res.json(bundle);
});

app.delete('/api/projects/:projectId', (req, res) => {
  db.deleteProject(req.params.projectId);
  projectRunMeta.delete(req.params.projectId);
  res.json({ deleted: true });
});

app.post('/api/projects/:projectId/upload', upload.array('files', 25), async (req, res) => {
  try {
    const project = db.getProject(String(req.params.projectId));
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) return res.status(400).json({ error: 'No files uploaded' });

    const ingested: DocumentRecord[] = [];
    for (const f of files) {
      const doc = await ingestSingleFile(project.projectId, f.path, f.originalname, f.mimetype);
      ingested.push(doc);
    }

    const bundle = await runProjectPipeline(project.projectId);
    res.json({ ingested, bundle });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

function walkFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

app.post('/api/projects/:projectId/load-nh753b', async (req, res) => {
  try {
    const project = db.getProject(String(req.params.projectId));
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (!fs.existsSync(NHAI_REAL_DIR)) {
      return res.status(404).json({ error: 'nhai_reference_data folder not found' });
    }

    const realFiles = walkFilesRecursive(NHAI_REAL_DIR)
      .filter((f) => {
        const lower = f.toLowerCase();
        if (!lower.endsWith('.pdf') && !lower.endsWith('.xlsx')) return false;
        // Skip >150MB raster drawings if extracted; keep all reports, schedules, TCS, cost estimate, and curve reports
        return fs.statSync(f).size < 100 * 1024 * 1024;
      })
      .sort();

    if (realFiles.length === 0) {
      return res.status(404).json({ error: 'No extracted NH-753B PDF/XLSX files found' });
    }

    const existingDocs = db.listDocuments(project.projectId);
    const existingNames = new Set(existingDocs.map((d) => d.fileName));
    for (const srcPath of realFiles) {
      const fileName = path.basename(srcPath);
      if (existingNames.has(fileName)) continue;
      const destPath = path.join(UPLOAD_DIR, `${Date.now()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
      fs.copyFileSync(srcPath, destPath);
      const ext = path.extname(fileName).toLowerCase();
      const mime =
        ext === '.pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      await ingestSingleFile(project.projectId, destPath, fileName, mime);
    }

    const updatedProj: ProjectRecord = {
      ...project,
      projectName: 'NH-753B Four-Laning (GJ/MH Border – Sagbara – Dediapada – Netrang)',
      nhNumber: 'NH-753B',
      state: 'Gujarat',
      projectType: 'four_laning',
      updatedAt: new Date().toISOString(),
    };
    db.upsertProject(updatedProj);

    const bundle = await runProjectPipeline(project.projectId);
    res.json({ bundle });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load NH-753B package' });
  }
});

app.post('/api/projects/:projectId/load-sample', async (req, res) => {
  try {
    const project = db.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (!fs.existsSync(SAMPLE_DPR_DIR)) {
      return res.status(404).json({ error: 'Sample DPR directory not generated yet. Run npm run generate:sample-dpr' });
    }
    const sampleFiles = fs
      .readdirSync(SAMPLE_DPR_DIR)
      .filter((f) => f.endsWith('.pdf') || f.endsWith('.xlsx') || f.endsWith('.csv'))
      .sort();

    // Clear previous docs if reloading cleanly
    const existingDocs = db.listDocuments(project.projectId);
    if (existingDocs.length === 0) {
      for (const fileName of sampleFiles) {
        const srcPath = path.join(SAMPLE_DPR_DIR, fileName);
        const destPath = path.join(UPLOAD_DIR, `${Date.now()}-${fileName}`);
        fs.copyFileSync(srcPath, destPath);
        const ext = path.extname(fileName).toLowerCase();
        const mime = ext === '.pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        await ingestSingleFile(project.projectId, destPath, fileName, mime);
      }
    }

    const bundle = await runProjectPipeline(project.projectId);
    res.json({ bundle });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample DPR' });
  }
});

app.post('/api/projects/:projectId/validate', async (req, res) => {
  try {
    const llmConfig = (req.body?.llmConfig as LlmConfig | undefined) ?? {
      enabled: false,
      provider: 'none',
      model: '',
    };
    const bundle = await runProjectPipeline(req.params.projectId, llmConfig);
    res.json({ bundle });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Validation failed' });
  }
});

app.patch('/api/projects/:projectId/tolerances', async (req, res) => {
  const project = db.getProject(req.params.projectId);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  const updated: ProjectRecord = {
    ...project,
    tolerances: { ...project.tolerances, ...(req.body ?? {}) },
    updatedAt: new Date().toISOString(),
  };
  db.upsertProject(updated);
  const bundle = await runProjectPipeline(project.projectId);
  res.json({ bundle });
});

app.patch('/api/documents/:documentId/type', async (req, res) => {
  const doc = db.getDocument(req.params.documentId);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  const { documentType } = req.body as { documentType: string };
  db.updateDocumentType(doc.documentId, documentType);
  const bundle = await runProjectPipeline(doc.projectId);
  res.json({ bundle });
});

app.get('/api/documents/:documentId/file', (req, res) => {
  const doc = db.getDocument(req.params.documentId);
  if (!doc || !fs.existsSync(doc.storedPath)) {
    return res.status(404).json({ error: 'Document file not found' });
  }
  res.setHeader('Content-Type', doc.mimeType || 'application/pdf');
  res.sendFile(doc.storedPath);
});

app.get('/api/documents/:documentId/pages/:pageNumber', (req, res) => {
  const page = db.getPage(req.params.documentId, Number(req.params.pageNumber));
  if (!page) return res.status(404).json({ error: 'Page not found' });
  res.json({ page });
});

app.get('/api/projects/:projectId/search', (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  if (!q) return res.json({ hits: [] });
  const docs = new Map(db.listDocuments(req.params.projectId).map((d) => [d.documentId, d]));
  const pages = db.listPagesForProject(req.params.projectId);
  const hits: Array<{
    documentId: string;
    fileName: string;
    docType: string;
    pageNumber: number;
    sectionPath: string;
    snippet: string;
  }> = [];

  for (const p of pages) {
    const idx = p.text.toLowerCase().indexOf(q);
    if (idx >= 0) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(p.text.length, idx + 140);
      const doc = docs.get(p.documentId);
      hits.push({
        documentId: p.documentId,
        fileName: doc?.fileName ?? p.documentId,
        docType: doc?.documentType ?? 'unknown',
        pageNumber: p.pageNumber,
        sectionPath: p.sectionPath,
        snippet: p.text.slice(start, end),
      });
    }
    if (hits.length >= 40) break;
  }
  res.json({ hits });
});

app.patch('/api/findings/:findingId', (req, res) => {
  const updated = db.updateFindingReview(req.params.findingId, req.body ?? {});
  if (!updated) return res.status(404).json({ error: 'Finding not found' });
  db.addAuditLog({
    auditId: `AUD-${crypto.randomUUID().slice(0, 8)}`,
    projectId: updated.projectId,
    eventType: 'REVIEWER_ACTION',
    actor: 'nhai-reviewer',
    details: `${updated.findingId} (${updated.ruleId}) marked ${updated.reviewStatus}${updated.reviewerComment ? `: ${updated.reviewerComment}` : ''}`,
    modelVersion: 'human-in-the-loop',
    ruleVersion: '2.0.0',
    createdAt: new Date().toISOString(),
  });
  res.json({ finding: updated });
});

app.get('/api/rules', (_req, res) => {
  const rules = loadRuleDefinitions(RULES_DIR, db.listCustomRules());
  res.json({ rules });
});

app.post('/api/rules', (req, res) => {
  const r = req.body as RuleDefinition;
  if (!r.ruleId || !r.ruleName) {
    return res.status(400).json({ error: 'ruleId and ruleName are required' });
  }
  const saved: RuleDefinition = {
    ...r,
    enabled: r.enabled ?? true,
    isCustom: true,
  };
  db.upsertCustomRule(saved);
  res.status(201).json({ rule: saved });
});

app.get('/api/projects/:projectId/export', async (req, res) => {
  const format = String(req.query.format ?? 'pdf').toLowerCase();
  const bundle = buildProjectBundle(req.params.projectId);
  if (!bundle) return res.status(404).json({ error: 'Project not found' });

  const slug = bundle.project.nhNumber.replace(/[^a-zA-Z0-9_-]/g, '_');

  if (format === 'csv') {
    const csv = generateCsvObservations(bundle.findings);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="DPR_Sentinel_${slug}_Observations.csv"`);
    return res.send(csv);
  }
  if (format === 'html') {
    const html = generateHtmlDossier(bundle);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="DPR_Sentinel_${slug}_Dossier.html"`);
    return res.send(html);
  }
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="DPR_Sentinel_${slug}_Audit.json"`);
    return res.send(JSON.stringify(bundle, null, 2));
  }

  const pdfBuf = await generatePdfDossier(bundle);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="DPR_Sentinel_${slug}_Review_Dossier.pdf"`);
  res.send(pdfBuf);
});

const PORT = Number(process.env.PORT ?? 8000);
app.listen(PORT, () => {
  console.log(`DPR Sentinel API listening on http://localhost:${PORT}`);
});
