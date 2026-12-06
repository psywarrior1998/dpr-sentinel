import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TOLERANCES } from '../db/database.js';
import { extractFromDocuments } from '../extraction/parameterExtractor.js';
import { classifyDocument } from '../ingestion/classifier.js';
import { parsePdfDocument } from '../ingestion/pdfParser.js';
import { parseSpreadsheetDocument } from '../ingestion/spreadsheetParser.js';
import { executeValidationEngine } from '../rules/ruleEngine.js';
import { loadRuleDefinitions } from '../rules/ruleLoader.js';
import type { DocumentRecord, PageRecord, ProjectRecord } from '../types/domain.js';
import { generateAllSampleDprFiles } from './generateSampleDpr.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');

async function runBenchmark() {
  const start = Date.now();
  const sampleDir = path.join(ROOT_DIR, 'sample_dpr');
  if (!fs.existsSync(sampleDir) || fs.readdirSync(sampleDir).length === 0) {
    await generateAllSampleDprFiles();
  }

  const project: ProjectRecord = {
    projectId: 'BENCH-001',
    projectName: 'NH-48 Four-Laning Benchmark',
    projectType: 'four_laning',
    state: 'Maharashtra',
    nhNumber: 'NH-48',
    startChainageKm: 12.0,
    endChainageKm: 54.5,
    designSpeedKmph: 100,
    numberOfLanes: 4,
    pavementType: 'flexible',
    applicableStandards: ['IRC:SP:84', 'IRC:37-2018', 'MoRTH'],
    tolerances: DEFAULT_TOLERANCES,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const files = fs
    .readdirSync(sampleDir)
    .filter((f) => f.endsWith('.pdf') || f.endsWith('.xlsx'))
    .sort();

  const docs: DocumentRecord[] = [];
  const pagesByDoc = new Map<string, PageRecord[]>();
  const allPages: PageRecord[] = [];

  for (let i = 0; i < files.length; i++) {
    const fileName = files[i];
    const fullPath = path.join(sampleDir, fileName);
    const docId = `DOC-${i + 1}`;
    const parsed = fileName.endsWith('.pdf')
      ? await parsePdfDocument(fullPath, docId)
      : { ...parseSpreadsheetDocument(fullPath, docId), isScanned: false, revision: null };

    const cls = classifyDocument(fileName, parsed.pages.map((p) => p.text).join('\n'));
    docs.push({
      documentId: docId,
      projectId: project.projectId,
      fileName,
      storedPath: fullPath,
      mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/xlsx',
      sha256: 'benchmark',
      documentType: cls.documentType,
      classificationConfidence: cls.confidence,
      classificationSignals: cls.signals,
      needsReview: cls.needsReview,
      pageCount: parsed.pageCount,
      isScanned: parsed.isScanned,
      ocrRequired: false,
      revision: parsed.revision,
      uploadedAt: new Date().toISOString(),
    });
    pagesByDoc.set(docId, parsed.pages);
    allPages.push(...parsed.pages);
  }

  const { parameters, boqItems, chainageEvents } = extractFromDocuments(project.projectId, docs, pagesByDoc);
  const rules = loadRuleDefinitions(path.join(ROOT_DIR, 'rules'));
  const output = executeValidationEngine(project, docs, allPages, parameters, boqItems, chainageEvents, rules);

  const golden = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'evaluation/golden_dataset.json'), 'utf-8')
  ) as {
    expected_parameters: Array<{ key: string; expected: string | number }>;
    expected_findings: Array<{ ruleId: string; description: string }>;
  };

  let paramMatched = 0;
  for (const ep of golden.expected_parameters) {
    const hit = parameters.some((p) => p.parameterKey === ep.key && p.normalizedValue === ep.expected);
    if (hit) paramMatched++;
    else console.log(`[PARAM MISS] ${ep.key} expected ${ep.expected}`);
  }

  const detectedRuleIds = new Set(output.findings.map((f) => f.ruleId));
  let findingMatched = 0;
  for (const ef of golden.expected_findings) {
    if (detectedRuleIds.has(ef.ruleId)) findingMatched++;
    else console.log(`[FINDING MISS] ${ef.ruleId}: ${ef.description}`);
  }

  const evidencedFindings = output.findings.filter((f) => f.evidence.length > 0 && f.evidence.every((e) => e.page >= 1));
  const latencyMs = Date.now() - start;

  const summary = {
    timestamp: new Date().toISOString(),
    documentsProcessed: docs.length,
    pagesProcessed: allPages.length,
    parametersExtracted: parameters.length,
    rulesExecuted: output.rulesExecuted,
    findingsDetected: output.findings.length,
    parameterRecall: Number((paramMatched / golden.expected_parameters.length).toFixed(3)),
    findingRecall: Number((findingMatched / golden.expected_findings.length).toFixed(3)),
    evidenceLinkAccuracy: Number((evidencedFindings.length / Math.max(1, output.findings.length)).toFixed(3)),
    completenessScore: output.completenessScore,
    endToEndLatencyMs: latencyMs,
  };

  fs.writeFileSync(
    path.join(ROOT_DIR, 'evaluation/latest_benchmark.json'),
    JSON.stringify(summary, null, 2)
  );
  console.log('\n=== DPR SENTINEL GOLDEN BENCHMARK ===');
  console.log(JSON.stringify(summary, null, 2));
}

runBenchmark().catch((e) => {
  console.error(e);
  process.exit(1);
});
