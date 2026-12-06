# Concept Note: DPR Sentinel v2.0 (NHAI Innovation Hackathon 8.0)

## 1. Problem Statement
National Highway Detailed Project Report (DPR) packages span hundreds to thousands of pages across Main Reports, Pavement and Geometric Design Reports, Hydrology & Drainage Studies, Geotechnical/Material Logs, Technical Schedules (A–D), Typical Cross Sections (TCS), GAD drawings, and multi-sheet BOQs. Manual appraisal across disconnected volumes leads to missed cross-document contradictions, unit/arithmetic errors, stale copy-paste specifications, and delayed project approvals.

## 2. Proposed Solution: DPR Sentinel v2.0
DPR Sentinel is a **two-layer accountable engineering validation engine**:
- **Layer 1 (Deterministic Extraction & IRC Physics Engine)**: Parses native PDFs, multi-sheet Excel BOQs/curve workbooks, and scanned drawings with page bounding-box coordinates (`pdfjs-dist` + `xlsx` + `tesseract.js` OCR fallback). Normalizes Indian highway units (`km+m` chainages, `Lakhs/Crores`, `cum`, `MSA`), builds a chainage-indexed parameter graph, and executes **39 versioned YAML rules** across four categories:
  - **NHAI Stage Completeness (`R-COMP-001`..`R-COMP-013`)**
  - **Numerical & Sequence Sanity (`R-NUM-001`..`R-NUM-008`)**
  - **Cross-Document Consistency (`R-XDOC-001`..`R-XDOC-010`)**
  - **Deterministic IRC/MoRTH Physics (`R-PHYS-001`..`R-PHYS-008`)**
- **Layer 2 (Bounded AI Advisor & Evidence Workbench)**: Optionally polishes reviewer observations into formal NHAI Appraisal Committee language while strictly prohibiting un-evidenced claims, altered numbers, or invented IRC clauses.

## 3. Proven Impact on Real NHAI Data & Benchmark QA
- **Official NHAI NH-753B DPR Package (11 files, 592 pages/sheets)**: Ingests the complete GJ/MH Border–Sagbara–Dediapada–Netrang package and surfaces **5 zero-false-positive findings**, including a critical **Wearing Course (BC) thickness conflict (`R-XDOC-004`)**—40 mm in Pavement Design Report (`p.37`), Main Report (`p.31`), and TCS Drawings (`p.2`) vs. 50 mm in Schedule B Clause 5.2.2 (`p.25`)—alongside a **Design Speed variance (`80 vs. 100 km/h`, `R-XDOC-003`)**, **skipped Sub-Estimate No. 7 in `RECAP (HAM)` (`R-NUM-008`)**, and missing Hydrology & Road Safety Audit volumes (`R-COMP-004`, `R-COMP-011`).
- **Golden Benchmark (`NH-48 QA Suite`, 7 files, 19 planted discrepancies)**: Achieves **100% Parameter Recall**, **100% Finding Recall**, and **100% Evidence-Link Accuracy** in **< 350 ms**.

## 4. Why It Wins
- **Zero-Hallucination Evidence Gate**: Every finding must cite exact source file name, page number, section/clause, extracted snippet, and highlighted bounding box.
- **Real Engineering Physics**: Verifies Rational Method hydrology (`Q = C·I·A/3.6`), Manning's culvert hydraulic capacity, horizontal curve radius vs. design speed (`R_min`), Stopping Sight Distance (`SSD`), VUP vertical clearance (`>= 5.5 m`), and BOQ volumetric math (`L × W × T`).
- **100% Offline-First NHAI Workflow**: Keeps sensitive government DPRs on-premise by default, supports human-in-the-loop Accept / Edit / Clarify / Reject sign-off with an immutable audit log, and exports audit-ready PDF, CSV, HTML, and JSON Review Dossiers.
