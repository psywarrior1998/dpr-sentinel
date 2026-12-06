import { createRequire } from 'node:module';
import type { PageRecord, ParsedTable, TextLine } from '../types/domain.js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const PRIORITY_SHEET_REGEX =
  /recap|normative|abstract|abs|boq|forest|lane|tcs|hcr|vcr|culvert|bridge|grade|summary|ra\b/i;

export function parseSpreadsheetDocument(
  filePath: string,
  documentId: string
): { pages: PageRecord[]; pageCount: number } {
  const workbook = XLSX.readFile(filePath);
  const pages: PageRecord[] = [];
  const sheetNames = workbook.SheetNames as string[];

  sheetNames.forEach((sheetName: string, idx: number) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }) as unknown[][];
    const isPriority = PRIORITY_SHEET_REGEX.test(sheetName) || sheetNames.length <= 8;
    const maxRows = isPriority ? 450 : 120;

    const stringRows = rows
      .slice(0, maxRows)
      .map((r) => r.map((c) => String(c ?? '').trim()))
      .filter((r) => r.some((cell) => cell.length > 0));

    if (stringRows.length === 0) return;

    const headerIdx = stringRows.findIndex((r) =>
      r.some((cell) =>
        /item|description|qty|quantity|rate|amount|chainage|radius|pvi|station|normative|sub estimate/i.test(cell)
      )
    );
    const headers = headerIdx >= 0 ? stringRows[headerIdx] : stringRows[0] ?? [];
    const bodyRows = headerIdx >= 0 ? stringRows.slice(headerIdx + 1) : stringRows.slice(1);

    const table: ParsedTable = {
      tableId: `${documentId}-S${idx + 1}-TBL-1`,
      documentId,
      pageNumber: pages.length + 1,
      caption: `Sheet: ${sheetName}`,
      headers,
      rows: bodyRows,
    };

    const pageNum = pages.length + 1;
    const lines: TextLine[] = stringRows.map((r, rIdx) => {
      const text = r.filter(Boolean).join(' | ');
      return {
        text,
        x: 36,
        y: 48 + rIdx * 18,
        bbox: {
          x: 34,
          y: 44 + rIdx * 18,
          width: 720,
          height: 16,
          pageWidth: 800,
          pageHeight: Math.max(600, 100 + stringRows.length * 18),
        },
      };
    });

    pages.push({
      pageId: `${documentId}-PG-${String(pageNum).padStart(4, '0')}`,
      documentId,
      pageNumber: pageNum,
      sectionPath: `Sheet: ${sheetName}`,
      text: lines.map((l) => l.text).join('\n'),
      lines,
      tables: bodyRows.length > 0 ? [table] : [],
      hasTable: bodyRows.length > 0,
      hasFigure: false,
      ocrConfidence: 1.0,
      pageWidth: 800,
      pageHeight: Math.max(600, 100 + stringRows.length * 18),
    });
  });

  return { pages, pageCount: pages.length };
}
