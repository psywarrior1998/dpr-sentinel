# Technical Documentation — DPR Sentinel v2.0

## 1. System Architecture
- **Frontend (`frontend/`)**: React 19, TypeScript, Tailwind CSS v4, Lucide icons, `pdfjs-dist` canvas renderer with bounding-box highlight overlay.
- **Backend (`backend/`)**: Node.js (v22+/v26) + Express + TypeScript, built-in `node:sqlite` (`data/dpr_sentinel.db`), `pdfjs-dist` layout-aware parser, `xlsx` spreadsheet parser, `tesseract.js` OCR fallback, `yaml` rule loader, `pdfkit` dossier generator.
- **Rules Repository (`rules/`)**:
  - `completeness_rules.yaml` (`R-COMP-001` .. `R-COMP-013`)
  - `numerical_rules.yaml` (`R-NUM-001` .. `R-NUM-008`)
  - `consistency_rules.yaml` (`R-XDOC-001` .. `R-XDOC-010`)
  - `technical_irc_rules.yaml` (`R-PHYS-001` .. `R-PHYS-008`)

## 2. Key API Endpoints
- `GET /api/projects`, `POST /api/projects`, `GET /api/projects/:id`
- `POST /api/projects/:id/upload` — Multi-file upload (`.pdf`, `.xlsx`, `.csv`, `.png/.jpg`)
- `POST /api/projects/:id/load-nh753b` — Loads the 11-file official NHAI NH-753B DPR package
- `POST /api/projects/:id/load-sample` — Loads the 7-file NH-48 QA Suite DPR package
- `POST /api/projects/:id/validate` — Re-runs extraction & deterministic validation
- `GET /api/projects/:id/search?q=...` — Full-text cross-document search
- `PATCH /api/findings/:findingId` — Reviewer Accept/Edit/Clarify/Reject + Audit Log
- `GET /api/projects/:id/export?format=pdf|csv|html|json` — Export Review Dossier

## 3. Golden Dataset Benchmark (`evaluation/golden_dataset.json`)
Executed via `npm run eval` over the 7-document NH-48 Sample DPR package:
- Parameter Extraction Recall: **100%**
- Expected Finding Recall: **100%**
- Evidence-Link Accuracy: **100%**
- End-to-End Processing Time: **< 1 second**
