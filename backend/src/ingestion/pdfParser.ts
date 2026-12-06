import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { BoundingBox, PageRecord, ParsedTable, TextLine } from '../types/domain.js';
import { cleanPdfText } from '../extraction/normalizer.js';

const require = createRequire(import.meta.url);
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.mjs');

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Groups positioned pdf.js text fragments into ordered reading lines and detects
 * multi-column tabular regions using horizontal spacing & column alignment.
 */
function buildLinesFromItems(
  items: RawTextItem[],
  pageWidth: number,
  pageHeight: number
): { lines: TextLine[]; tables: ParsedTable[]; rawText: string } {
  if (items.length === 0) {
    return { lines: [], tables: [], rawText: '' };
  }

  // Fast path for dense CAD drawing exports (e.g. Typical Cross Section vector PDFs with 5,000+ fragments)
  const isDenseCad = items.length > 2500;
  const cappedItems = isDenseCad ? items.slice(0, 4000) : items;

  // Sort top-to-bottom (PDF y decreases downward, so higher y comes first), then left-to-right
  const sorted = [...cappedItems].sort((a, b) => {
    if (Math.abs(a.y - b.y) <= 3.5) return a.x - b.x;
    return b.y - a.y;
  });

  const rows: RawTextItem[][] = [];
  for (const item of sorted) {
    if (!item.str || !item.str.trim()) continue;
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  const lines: TextLine[] = [];
  const rowColumns: { rowIndex: number; cells: string[]; text: string }[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const rowItems = rows[idx].sort((a, b) => a.x - b.x);
    let lineText = '';
    const cells: string[] = [];
    let currentCell = '';
    let prevEnd = rowItems[0].x;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const it of rowItems) {
      const gap = it.x - prevEnd;
      if (lineText.length > 0) {
        if (gap > 14) {
          lineText += ' | ';
          cells.push(currentCell.trim());
          currentCell = it.str;
        } else if (gap > 2.2) {
          lineText += ' ';
          currentCell += ' ' + it.str;
        } else {
          currentCell += it.str;
        }
      } else {
        currentCell = it.str;
      }
      lineText += it.str;
      prevEnd = it.x + Math.max(it.width, it.str.length * 4);

      minX = Math.min(minX, it.x);
      maxX = Math.max(maxX, it.x + Math.max(it.width, 12));
      // Convert PDF bottom-left Y to top-left Y for browser rendering
      const topY = pageHeight - it.y - Math.max(it.height, 10);
      minY = Math.min(minY, topY);
      maxY = Math.max(maxY, topY + Math.max(it.height, 12));
    }
    if (currentCell.trim()) cells.push(currentCell.trim());

    const bbox: BoundingBox = {
      x: Math.max(0, minX - 2),
      y: Math.max(0, minY - 2),
      width: Math.max(10, maxX - minX + 4),
      height: Math.max(12, maxY - minY + 4),
      pageWidth,
      pageHeight,
    };

    const cleanedLine = lineText.replace(/\s+/g, ' ').trim();
    lines.push({
      text: cleanedLine,
      x: minX,
      y: minY,
      bbox,
    });

    if (cells.length >= 2) {
      rowColumns.push({ rowIndex: idx, cells, text: cleanedLine });
    }
  }

  // Group contiguous multi-column rows into tables
  const tables: ParsedTable[] = [];
  let currentGroup: typeof rowColumns = [];
  for (let i = 0; i < rowColumns.length; i++) {
    const cur = rowColumns[i];
    const prev = currentGroup[currentGroup.length - 1];
    if (!prev || cur.rowIndex - prev.rowIndex <= 2) {
      currentGroup.push(cur);
    } else {
      if (currentGroup.length >= 2) {
        const captionIdx = Math.max(0, currentGroup[0].rowIndex - 1);
        const caption = lines[captionIdx]?.text ?? '';
        tables.push({
          tableId: `TBL-${tables.length + 1}`,
          documentId: '',
          pageNumber: 0,
          caption,
          headers: currentGroup[0].cells,
          rows: currentGroup.slice(1).map((r) => r.cells),
        });
      }
      currentGroup = [cur];
    }
  }
  if (currentGroup.length >= 2) {
    const captionIdx = Math.max(0, currentGroup[0].rowIndex - 1);
    const caption = lines[captionIdx]?.text ?? '';
    tables.push({
      tableId: `TBL-${tables.length + 1}`,
      documentId: '',
      pageNumber: 0,
      caption,
      headers: currentGroup[0].cells,
      rows: currentGroup.slice(1).map((r) => r.cells),
    });
  }

  const rawText = cleanPdfText(lines.map((l) => l.text).join('\n'));
  return { lines, tables, rawText };
}

function detectSectionHeading(lines: TextLine[], currentSection: string): string {
  for (const line of lines.slice(0, 12)) {
    const t = line.text.trim();
    if (/^(?:chapter|section)?\s*\d+(?:\.\d+){0,2}\s+[A-Z][A-Za-z0-9\s,&()/-]{3,70}$/.test(t)) {
      return t;
    }
    if (/^(?:TABLE|ANNEXURE|APPENDIX|SCHEDULE)\s+[A-Z0-9.-]+/i.test(t) && t.length < 85) {
      return t;
    }
  }
  return currentSection;
}

export async function parsePdfDocument(
  filePath: string,
  documentId: string
): Promise<{ pages: PageRecord[]; pageCount: number; isScanned: boolean; revision: string | null }> {
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const pages: PageRecord[] = [];

  let currentSection = 'Document Front Matter';
  let totalChars = 0;
  let revision: string | null = null;

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();

    const items: RawTextItem[] = [];
    for (const item of textContent.items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    }>) {
      if (!item.str || !item.transform) continue;
      items.push({
        str: item.str,
        x: item.transform[4] ?? 0,
        y: item.transform[5] ?? 0,
        width: item.width ?? 0,
        height: item.height ?? 10,
      });
    }

    const { lines, tables, rawText } = buildLinesFromItems(items, viewport.width, viewport.height);
    totalChars += rawText.length;

    if (!revision) {
      const revMatch = rawText.match(/\bRev(?:ision)?\s*[:#-]?\s*(R\d+|V\d+(?:\.\d+)?)\b/i);
      if (revMatch) revision = revMatch[1].toUpperCase();
    }

    currentSection = detectSectionHeading(lines, currentSection);
    for (const t of tables) {
      t.documentId = documentId;
      t.pageNumber = pageNum;
      t.tableId = `${documentId}-P${pageNum}-${t.tableId}`;
    }

    const hasFigure = /figure|fig\.|drawing|typical\s+cross\s+section|tcs|gad|plan\s*&\s*profile|scale\s*:/i.test(
      rawText
    );
    const ocrConfidence = rawText.length >= 40 ? 0.96 : 0.4;

    pages.push({
      pageId: `${documentId}-PG-${String(pageNum).padStart(4, '0')}`,
      documentId,
      pageNumber: pageNum,
      sectionPath: currentSection,
      text: rawText.slice(0, 24000),
      lines: lines.slice(0, 350),
      tables: tables.slice(0, 12),
      hasTable: tables.length > 0,
      hasFigure,
      ocrConfidence,
      pageWidth: viewport.width,
      pageHeight: viewport.height,
    });
  }

  const avgCharsPerPage = pageCount > 0 ? totalChars / pageCount : 0;
  const isScanned = avgCharsPerPage < 45;

  return { pages, pageCount, isScanned, revision };
}

export function isSupportedImage(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ['.png', '.jpg', '.jpeg', '.bmp', '.webp', '.tif', '.tiff'].includes(ext);
}
