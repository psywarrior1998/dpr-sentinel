import { createWorker } from 'tesseract.js';
import type { PageRecord } from '../types/domain.js';
import { cleanPdfText } from '../extraction/normalizer.js';

/**
 * Runs Tesseract OCR on uploaded raster drawing images (TCS scans, scanned pages, GAD snapshots).
 * Falls back gracefully if offline/traineddata is unavailable without crashing the pipeline.
 */
export async function parseImageWithOcr(
  filePath: string,
  documentId: string
): Promise<{ pages: PageRecord[]; ocrConfidence: number }> {
  let extractedText = '';
  let confidence = 0.65;

  try {
    const worker = await createWorker('eng');
    const result = await worker.recognize(filePath);
    extractedText = cleanPdfText(result.data.text || '');
    confidence = Number(Math.max(0.45, Math.min(0.95, (result.data.confidence || 70) / 100)).toFixed(2));
    await worker.terminate();
  } catch {
    extractedText = '[OCR unavailable offline for raster image; upload text-layer PDF or ensure English tessdata is cached]';
    confidence = 0.35;
  }

  const rawLines = extractedText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const lines = rawLines.map((text, idx) => ({
    text,
    x: 40,
    y: 40 + idx * 18,
    bbox: {
      x: 38,
      y: 38 + idx * 18,
      width: 520,
      height: 16,
      pageWidth: 800,
      pageHeight: 1100,
    },
  }));

  return {
    pages: [
      {
        pageId: `${documentId}-PG-0001`,
        documentId,
        pageNumber: 1,
        sectionPath: 'OCR Drawing / Scanned Sheet',
        text: extractedText,
        lines,
        tables: [],
        hasTable: false,
        hasFigure: true,
        ocrConfidence: confidence,
        pageWidth: 800,
        pageHeight: 1100,
      },
    ],
    ocrConfidence: confidence,
  };
}
