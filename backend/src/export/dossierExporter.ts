import PDFDocument from 'pdfkit';
import type {
  AuditLogEntry,
  ChecklistItemResult,
  DocumentRecord,
  ExtractedParameter,
  Finding,
  ProjectRecord,
} from '../types/domain.js';

export interface DossierPayload {
  project: ProjectRecord;
  documents: DocumentRecord[];
  parameters: ExtractedParameter[];
  findings: Finding[];
  checklist: ChecklistItemResult[];
  completenessScore: number;
  rulesExecuted: number;
  auditLogs: AuditLogEntry[];
}

export async function generatePdfDossier(data: DossierPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const critCount = data.findings.filter((f) => f.severity === 'critical').length;
    const majorCount = data.findings.filter((f) => f.severity === 'major').length;
    const modCount = data.findings.filter((f) => f.severity === 'moderate').length;
    const totalPages = data.documents.reduce((s, d) => s + d.pageCount, 0);

    // Header Banner
    doc.rect(45, 45, 505, 76).fill('#0f172a');
    doc.fillColor('#f8fafc').fontSize(18).font('Helvetica-Bold').text('DPR SENTINEL — NHAI TECHNICAL REVIEW DOSSIER', 60, 62);
    doc
      .fillColor('#cbd5e1')
      .fontSize(10)
      .font('Helvetica')
      .text(`Project: ${data.project.projectName} (${data.project.nhNumber} | ${data.project.state})`, 60, 88);
    doc.text(
      `Generated: ${new Date().toISOString()} | Applicable Standards: ${data.project.applicableStandards.join(', ')}`,
      60,
      102
    );

    doc.y = 140;
    doc.fillColor('#0f172a').fontSize(13).font('Helvetica-Bold').text('1. Executive Summary');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    doc.text(
      `Documents Reviewed: ${data.documents.length}   |   Total Pages: ${totalPages}   |   Parameters Extracted: ${data.parameters.length}`
    );
    doc.text(
      `Rules Executed: ${data.rulesExecuted}   |   NHAI Checklist Completeness: ${data.completenessScore}%`
    );
    doc.text(
      `Total Findings: ${data.findings.length}   (Critical: ${critCount}, Major: ${majorCount}, Moderate: ${modCount})`
    );

    doc.moveDown(0.8);
    doc.fontSize(13).font('Helvetica-Bold').text('2. Document Inventory');
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica');
    for (const d of data.documents) {
      doc.text(
        `• ${d.fileName} — Type: ${d.documentType} (${Math.round(d.classificationConfidence * 100)}% conf) | Pages: ${d.pageCount} | Rev: ${d.revision ?? 'N/A'} | SHA256: ${d.sha256.slice(0, 12)}...`
      );
    }

    doc.moveDown(0.8);
    doc.fontSize(13).font('Helvetica-Bold').text('3. Prioritized Engineering Observations');
    doc.moveDown(0.4);

    data.findings.forEach((f, idx) => {
      if (doc.y > 700) doc.addPage();
      const sevColor =
        f.severity === 'critical'
          ? '#b91c1c'
          : f.severity === 'major'
            ? '#c2410c'
            : '#0369a1';
      doc
        .fillColor(sevColor)
        .fontSize(10.5)
        .font('Helvetica-Bold')
        .text(`[${idx + 1}] [${f.severity.toUpperCase()}] ${f.ruleId} — ${f.title}`);
      doc.fillColor('#1e293b').fontSize(9.5).font('Helvetica');
      doc.text(`Status: ${f.reviewStatus.toUpperCase()} | Confidence: ${Math.round(f.confidence * 100)}% | Ref: ${f.applicableReference}`);
      doc.text(`Observation: ${f.description}`);
      if (f.formulaTrace) {
        doc.fillColor('#334155').font('Helvetica-Oblique').text(`Calculation Trace: ${f.formulaTrace}`);
      }
      doc.fillColor('#1e293b').font('Helvetica').text('Evidence:');
      for (const ev of f.evidence.slice(0, 4)) {
        doc.text(`  - ${ev.fileName}, p.${ev.page} (${ev.section}): "${ev.snippet.slice(0, 140)}"`);
      }
      doc.font('Helvetica-Bold').text(`Recommended Action: ${f.recommendedAction}`);
      if (f.reviewerComment) {
        doc.font('Helvetica-Oblique').text(`Reviewer Note: ${f.reviewerComment}`);
      }
      doc.moveDown(0.6);
    });

    doc.addPage();
    doc.fillColor('#0f172a').fontSize(13).font('Helvetica-Bold').text('4. NHAI DPR Completeness Checklist');
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica');
    for (const c of data.checklist) {
      doc.text(`[${c.status.toUpperCase()}] ${c.ruleId} — ${c.itemName}: ${c.details}`);
    }

    doc.moveDown(0.8);
    doc.fontSize(13).font('Helvetica-Bold').text('5. Rule-Version & Audit Trail');
    doc.moveDown(0.3);
    doc.fontSize(8.5).font('Helvetica');
    for (const a of data.auditLogs.slice(0, 15)) {
      doc.text(`${a.createdAt} | ${a.eventType} | ${a.actor} | ${a.details} (Rules ${a.ruleVersion})`);
    }

    doc.end();
  });
}

export function generateCsvObservations(findings: Finding[]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = [
    'Finding ID',
    'Rule ID',
    'Severity',
    'Category',
    'Title',
    'Description',
    'Formula Trace',
    'Evidence Citations',
    'Applicable Reference',
    'Confidence',
    'Review Status',
    'Reviewer Comment',
    'Recommended Action',
  ].join(',');

  const rows = findings.map((f) => {
    const citations = f.evidence
      .map((e) => `${e.fileName} p.${e.page} [${e.extractedValue}]`)
      .join(' | ');
    return [
      f.findingId,
      f.ruleId,
      f.severity.toUpperCase(),
      f.category,
      f.title,
      f.description,
      f.formulaTrace ?? '',
      citations,
      f.applicableReference,
      `${Math.round(f.confidence * 100)}%`,
      f.reviewStatus,
      f.reviewerComment,
      f.recommendedAction,
    ]
      .map(esc)
      .join(',');
  });

  return '\uFEFF' + [header, ...rows].join('\n');
}

export function generateHtmlDossier(data: DossierPayload): string {
  const crit = data.findings.filter((f) => f.severity === 'critical').length;
  const maj = data.findings.filter((f) => f.severity === 'major').length;
  const mod = data.findings.filter((f) => f.severity === 'moderate').length;

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const findingsHtml = data.findings
    .map(
      (f, i) => `
    <div class="finding ${f.severity}">
      <div class="f-head">
        <span class="badge ${f.severity}">${f.severity.toUpperCase()}</span>
        <strong>#${i + 1} ${esc(f.ruleId)} — ${esc(f.title)}</strong>
        <span class="status">${esc(f.reviewStatus.toUpperCase())} (${Math.round(f.confidence * 100)}%)</span>
      </div>
      <p>${esc(f.description)}</p>
      ${f.formulaTrace ? `<div class="trace"><strong>Engineering Check:</strong> ${esc(f.formulaTrace)}</div>` : ''}
      <div class="ev"><strong>Evidence:</strong><ul>${f.evidence
        .map(
          (e) =>
            `<li><code>${esc(e.fileName)} p.${e.page}</code> (${esc(e.section)}): "${esc(e.snippet)}"</li>`
        )
        .join('')}</ul></div>
      <p><strong>Recommended Action:</strong> ${esc(f.recommendedAction)}</p>
      ${f.reviewerComment ? `<p><strong>Reviewer Comment:</strong> ${esc(f.reviewerComment)}</p>` : ''}
    </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>DPR Sentinel Review Dossier — ${esc(data.project.projectName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; max-width: 1000px; margin: 32px auto; padding: 0 20px; line-height: 1.5; }
  .hero { background: #0f172a; color: #f8fafc; padding: 24px 28px; border-radius: 12px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
  .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; background: #f8fafc; }
  .card strong { font-size: 22px; display: block; }
  .finding { border: 1px solid #cbd5e1; border-left: 5px solid #64748b; border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
  .finding.critical { border-left-color: #dc2626; background: #fef2f2; }
  .finding.major { border-left-color: #ea580c; background: #fff7ed; }
  .finding.moderate { border-left-color: #0284c7; background: #f0f9ff; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; color: #fff; font-size: 11px; font-weight: 700; margin-right: 8px; }
  .badge.critical { background: #dc2626; }
  .badge.major { background: #ea580c; }
  .badge.moderate { background: #0284c7; }
  .trace { background: #ffffff; border: 1px dashed #94a3b8; padding: 8px 10px; border-radius: 6px; font-family: monospace; font-size: 12px; margin: 8px 0; }
  .status { float: right; font-size: 12px; color: #475569; }
</style>
</head>
<body>
  <div class="hero">
    <h1>DPR Sentinel — NHAI Technical Review Dossier</h1>
    <p>${esc(data.project.projectName)} | ${esc(data.project.nhNumber)} | ${esc(data.project.state)} | Standards: ${esc(data.project.applicableStandards.join(', '))}</p>
  </div>
  <div class="grid">
    <div class="card"><span>Completeness</span><strong>${data.completenessScore}%</strong></div>
    <div class="card"><span>Documents / Pages</span><strong>${data.documents.length} / ${data.documents.reduce((s, d) => s + d.pageCount, 0)}</strong></div>
    <div class="card"><span>Critical Findings</span><strong>${crit}</strong></div>
    <div class="card"><span>Major / Moderate</span><strong>${maj} / ${mod}</strong></div>
  </div>
  <h2>Prioritized Observations</h2>
  ${findingsHtml}
</body>
</html>`;
}
