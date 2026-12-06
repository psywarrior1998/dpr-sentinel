import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, FileText, Highlighter, ZoomIn, ZoomOut } from 'lucide-react';
import type { EvidenceItem } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfEvidenceViewerProps {
  evidence: EvidenceItem | null;
}

interface PageTextPayload {
  text: string;
  lines: Array<{ text: string; bbox: { x: number; y: number; width: number; height: number } }>;
}

export function PdfEvidenceViewer({ evidence }: PdfEvidenceViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [renderSize, setRenderSize] = useState({ width: 0, height: 0, pdfWidth: 595, pdfHeight: 842 });
  const [pageText, setPageText] = useState<PageTextPayload | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    if (evidence) {
      setPageNum(evidence.page || 1);
    }
  }, [evidence]);

  useEffect(() => {
    if (!evidence) return;
    let cancelled = false;
    setPdfError(null);

    const isPdf = evidence.fileName.toLowerCase().endsWith('.pdf');

    fetch(`/api/documents/${evidence.documentId}/pages/${pageNum}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.page) {
          setPageText({ text: d.page.text, lines: d.page.lines });
        }
      })
      .catch(() => {});

    if (!isPdf) {
      setNumPages(1);
      return;
    }

    const url = `/api/documents/${evidence.documentId}/file`;
    const task = pdfjsLib.getDocument(url);

    task.promise
      .then(async (pdf) => {
        if (cancelled) return;
        setNumPages(pdf.numPages);
        const safePage = Math.min(Math.max(1, pageNum), pdf.numPages);
        const page = await pdf.getPage(safePage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1.0 });
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        setRenderSize({
          width: viewport.width,
          height: viewport.height,
          pdfWidth: baseViewport.width,
          pdfHeight: baseViewport.height,
        });

        await page.render({ canvasContext: ctx, viewport }).promise;
      })
      .catch((err) => {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'Unable to render PDF page');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [evidence, pageNum, scale]);

  if (!evidence) {
    return (
      <div className="flex h-72 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/50 text-sm text-slate-400">
        Select an evidence card above to inspect the exact source PDF page and highlighted citation.
      </div>
    );
  }

  const isPdf = evidence.fileName.toLowerCase().endsWith('.pdf');
  const bbox = evidence.bbox;
  const scaleX = renderSize.pdfWidth > 0 ? renderSize.width / renderSize.pdfWidth : 1;
  const scaleY = renderSize.pdfHeight > 0 ? renderSize.height / renderSize.pdfHeight : 1;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 font-medium text-slate-200">
          <FileText className="h-4 w-4 text-amber-400" />
          <span className="truncate max-w-[230px]">{evidence.fileName}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
            p.{pageNum} / {numPages}
          </span>
          {bbox && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
              <Highlighter className="h-3 w-3" /> Highlight pinned
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            disabled={pageNum <= 1}
            className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            title="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            disabled={pageNum >= numPages}
            className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            title="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          {isPdf && (
            <>
              <button
                onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
                className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.15).toFixed(2))))}
                className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="max-h-[460px] overflow-auto bg-slate-950 p-3">
        {isPdf && !pdfError ? (
          <div className="relative mx-auto w-fit shadow-2xl">
            <canvas ref={canvasRef} className="block rounded border border-slate-800 bg-white" />
            {bbox && renderSize.width > 0 && pageNum === evidence.page && (
              <div
                className="pointer-events-none absolute rounded border-2 border-rose-500 bg-amber-300/35 shadow-[0_0_0_4px_rgba(245,158,11,0.2)]"
                style={{
                  left: `${bbox.x * scaleX}px`,
                  top: `${bbox.y * scaleY}px`,
                  width: `${Math.max(80, bbox.width * scaleX)}px`,
                  height: `${Math.max(16, bbox.height * scaleY)}px`,
                }}
              />
            )}
          </div>
        ) : (
          <div className="space-y-1.5 font-mono text-xs text-slate-300">
            {pdfError && (
              <div className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">
                Showing extracted spreadsheet/text view ({pdfError})
              </div>
            )}
            {(pageText?.lines ?? []).map((line, i) => {
              const hit =
                evidence.snippet &&
                line.text.toLowerCase().includes(evidence.snippet.slice(0, 24).toLowerCase());
              return (
                <div
                  key={i}
                  className={`rounded px-2 py-1 ${
                    hit
                      ? 'border border-amber-400 bg-amber-500/20 font-semibold text-amber-100'
                      : 'border border-transparent hover:bg-slate-900'
                  }`}
                >
                  {line.text}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
