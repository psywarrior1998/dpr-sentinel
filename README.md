# DPR Sentinel v2.0

[![CI](https://github.com/psywarrior1998/dpr-sentinel/actions/workflows/ci.yml/badge.svg)](https://github.com/psywarrior1998/dpr-sentinel/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22.5%2B%20%28v24%20Recommended%29-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Rules](https://img.shields.io/badge/IRC%20%2F%20MoRTH%20Rules-39-0f172a)
![License](https://img.shields.io/badge/License-MIT-blue)

**DPR Sentinel** is an evidence-linked, chainage-aware AI and deterministic engineering physics validation engine for National Highway Detailed Project Reports (DPRs), built for **NHAI Innovation Hackathon 8.0**.

> *"DPR Sentinel does not replace the NHAI reviewer. It turns a 1,000-page highway DPR package into an audit-ready, chainage-indexed review dossier in seconds — with zero hallucinations and page-level proof."*

---

## Key Capabilities

1. **1D Chainage-Aligned Highway Digital Twin**
   Maps extracted parameters, structures, and cross-volume discrepancies along exact highway chainages (e.g., `km 12+000` to `km 54+500`).
2. **Deterministic IRC / MoRTH Physics & Validation Engine (39 YAML Rules)**
   - **Volumetric BOQ Pavement Math (`R-PHYS-001`)**: Verifies `Length × Width × Thickness` against itemized BOQ `cum` quantities.
   - **Hydrology Rational Formula (`Q = C·I·A / 3.6`) & Manning's Hydraulic Capacity**: Verifies flood discharge calculations and box/pipe culvert hydraulic adequacy against `Q_design`.
   - **IRC:73 / IRC:SP:84 Geometric Coupling**: Checks `R_min = V² / (127·(e+f))`, Stopping Sight Distance (`SSD`), superelevation limits (`<= 7%`), and VUP vertical clearance (`>= 5.5 m`).
   - **IRC:37 Subgrade CBR Adequacy**: Cross-checks Materials lab soaked CBR against Pavement Design CBR.
3. **Click-to-Highlight PDF Evidence Workbench**
   Every finding cites its exact source file, page number, section/clause, and extracted snippet — clicking an observation renders the source PDF page in-browser with bounding-box highlights.
4. **Multi-Format Ingestion**
   Parses native PDFs (`pdfjs-dist`), scanned/image drawings (`tesseract.js` OCR fallback), and multi-sheet `.xlsx` / `.csv` BOQ & curve workbooks (`xlsx`).
5. **100% Offline-First Governance**
   Runs fully deterministically on-premise using SQLite (`node:sqlite`) with zero external data egress by default. An optional Layer-2 LLM advisor can polish reviewer phrasing while preserving all numbers and citations.
6. **Human-in-the-Loop Sign-Off & Audit-Ready Exports**
   Supports Accept / Edit / Clarify / Reject workflows backed by an immutable audit log and one-click export to **PDF Review Dossier**, **Excel-ready CSV**, **HTML Dossier**, and **JSON Audit Trail**.

---

## System Architecture

```mermaid
flowchart LR
    A["Multi-Format DPR Package\n(PDF, XLSX, CSV, PNG/JPG)"] --> B["Layer 1: Ingestion & OCR\npdfjs-dist · xlsx · tesseract.js"]
    B --> C["Normalizer & Extractor\nChainages · Lakhs/Crores · MSA · Units"]
    C --> D["Chainage-Indexed Graph\n& SQLite Store (node:sqlite)"]
    E["39 Versioned YAML Rules\nCompleteness · Numerical · X-Doc · IRC Physics"] --> F["Deterministic Validation Engine"]
    D --> F
    F --> G["Layer 2: Optional LLM Advisor\n(Offline by Default · Strict Evidence Gate)"]
    G --> H["React 19 Evidence Workbench\nClick-to-Highlight PDF · 1D Corridor Twin"]
    H --> I["Exports\nPDF Dossier · CSV · HTML · JSON Audit"]
```

---

## Rule Coverage (39 Rules)

| Category | Rule IDs | Count | Focus Areas |
|---|---|---:|---|
| **Completeness** | `R-COMP-001` .. `R-COMP-013` | 13 | NHAI volume presence (Main, Design, Traffic, Drainage, Geotech, Structures/GAD, TCS, BOQ, Schedules A–D, Road Safety Audit) |
| **Cross-Document Consistency** | `R-XDOC-001` .. `R-XDOC-010` | 10 | Project length, chainage span, design speed, pavement crust/BC thickness, carriageway width, CBR, MSA, BOQ rate/quantity alignment |
| **Numerical & Sequence Sanity** | `R-NUM-001` .. `R-NUM-008` | 8 | Arithmetic checks, Lakhs/Crores consistency, `RECAP` sub-estimate numbering continuity, negative/outlier sanity |
| **IRC / MoRTH Physics** | `R-PHYS-001` .. `R-PHYS-008` | 8 | Volumetric BOQ check, Rational hydrology `Q = C·I·A/3.6`, Manning's culvert capacity, `R_min`, `SSD`, superelevation, VUP clearance, CBR adequacy |

---

## Verified Benchmark & Real-Data Results

### 1. Golden QA Benchmark (`NH-48 QA Suite` — 7 files, 19 planted discrepancies)
Executed via `npm run eval` against [`evaluation/golden_dataset.json`](evaluation/golden_dataset.json):

| Metric | Measured Result |
|---|---:|
| Documents / Pages Processed | 7 files / 9 pages |
| Parameters Extracted | 57 |
| Rules Executed | 39 |
| Parameter Extraction Recall | **100%** (`1.0`) |
| Expected Finding Recall | **100%** (`1.0`) |
| Evidence-Link Accuracy | **100%** (`1.0`) |
| End-to-End Latency | **< 1 second** |

### 2. Official NHAI Reference Package (`NH-753B` — 11 files, 592 pages/sheets)
Tested on the Gujarat/Maharashtra Border – Sagbara – Dediapada – Netrang NH-753B DPR package, surfacing **5 zero-false-positive findings** including:
- **`R-XDOC-004` (Critical)**: Bituminous Concrete (BC) wearing course thickness conflict — **40 mm** in Pavement Design Report (`p.37`), Main Report (`p.31`), and TCS Drawings (`p.2`) vs. **50 mm** in Schedule B Clause 5.2.2 (`p.25`).
- **`R-XDOC-003`**: Design speed variance (**80 km/h** vs. **100 km/h**) across volumes.
- **`R-NUM-008`**: Skipped Sub-Estimate No. 7 in `RECAP (HAM)` (`Cost Estimate R4`).
- **`R-COMP-004` / `R-COMP-011`**: Missing Hydrology & Road Safety Audit volumes.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.5`** (`v24+` recommended — uses built-in `node:sqlite`)
- **npm `>= 10`**

### Install, Verify & Run
```bash
# 1. Install dependencies across workspaces
npm install

# 2. (Optional) Configure environment variables
cp .env.example .env

# 3. Generate the NH-48 Sample DPR package (7 files in sample_dpr/)
npm run generate:sample-dpr

# 4. Run unit tests, Golden Benchmark evaluation, and production build
npm test
npm run eval
npm run build

# 5. Start both API (port 8000) and Web UI (port 5173)
npm run dev
```
Open **`http://localhost:5173`** and click **Load NH-48 QA Suite** (or upload your own DPR PDFs, `.xlsx`/`.csv` BOQs, and scanned drawings).

> **Note on NH-753B Reference Data**: Official NHAI reference files (`nhai_reference_data/`, ~693 MB) and local runtime databases (`data/`) are excluded from Git. To use the **Load Real NH-753B DPR** shortcut in the UI, place the extracted NH-753B package files under `nhai_reference_data/`.

---

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run Express API (`localhost:8000`) and Vite React UI (`localhost:5173`) concurrently |
| `npm run build` | Compile backend TypeScript (`backend/dist`) and build frontend Vite bundle (`frontend/dist`) |
| `npm test` | Run backend unit tests (`node:test` via `tsx`) for normalizers, IRC calculators, and classifier |
| `npm run eval` | Run the end-to-end Golden Benchmark against `evaluation/golden_dataset.json` |
| `npm run generate:sample-dpr` | Generate the 7-file NH-48 QA DPR dataset in `sample_dpr/` |

---

## Project Structure

```text
dpr-sentinel/
├── backend/
│   ├── src/
│   │   ├── db/            # SQLite schema & persistence (node:sqlite)
│   │   ├── export/        # PDF, CSV, HTML, JSON dossier generators
│   │   ├── extraction/    # Indian unit/chainage normalizer & parameter extractor
│   │   ├── ingestion/     # PDF (pdfjs-dist), Excel/CSV (xlsx), OCR (tesseract.js) & classifier
│   │   ├── llm/           # Bounded optional Layer-2 LLM phrasing advisor
│   │   ├── rules/         # YAML loader, IRC physics calculators & deterministic rule engine
│   │   ├── scripts/       # Sample DPR generator, Golden Benchmark runner, submission builder
│   │   ├── types/         # Shared domain types
│   │   └── server.ts      # Express REST API server
│   └── tests/             # Unit tests
├── frontend/
│   └── src/
│       ├── components/    # PdfEvidenceViewer (bounding-box highlight canvas)
│       └── App.tsx        # NHAI Review Workbench UI & 1D Chainage Corridor Twin
├── rules/                 # 39 versioned YAML rules (completeness, consistency, numerical, IRC)
├── prompts/               # Reference prompt templates for classification, extraction & review
├── evaluation/            # Golden dataset & latest benchmark metrics JSON
├── sample_dpr/            # 7-file synthetic NH-48 QA DPR package
└── docs/                  # Concept note, technical documentation & 3-minute demo script
```

---

## API Overview

| Method & Path | Purpose |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/benchmark` | Latest Golden Benchmark metrics |
| `GET / POST /api/projects` | List or create DPR review projects |
| `GET / DELETE /api/projects/:projectId` | Retrieve full project bundle or delete project |
| `POST /api/projects/:projectId/upload` | Upload PDF, XLSX, CSV, or image files |
| `POST /api/projects/:projectId/load-sample` | Load the 7-file NH-48 QA Suite |
| `POST /api/projects/:projectId/load-nh753b` | Load the 11-file NH-753B DPR (if `nhai_reference_data/` exists) |
| `POST /api/projects/:projectId/validate` | Re-run extraction and deterministic validation |
| `GET /api/projects/:projectId/search?q=...` | Cross-document full-text search |
| `PATCH /api/findings/:findingId` | Record reviewer Accept / Edit / Clarify / Reject decision |
| `GET /api/projects/:projectId/export?format=pdf\|csv\|html\|json` | Export Review Dossier |
| `GET / POST /api/rules` | Inspect YAML/custom rules or add custom validation rules |

---

## Documentation
- [Concept Note](docs/concept_note.md)
- [Technical Documentation](docs/technical_documentation.md)
- [3-Minute Live Demo Script](docs/demo_script.md)

## License
Released under the [MIT License](LICENSE).
