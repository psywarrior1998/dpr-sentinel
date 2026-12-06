# 3-Minute Live Demo Script — DPR Sentinel v2.0

1. **0:00–0:25 | Problem & Setup**:
   - Open `http://localhost:5173`.
   - Explain that NHAI DPR packages span 500–1,000+ pages across 7–11 disconnected PDFs and Excel workbooks, where manual review routinely misses cross-volume contradictions and engineering math errors.

2. **0:25–1:25 | Track 1 — Real Official NHAI NH-753B DPR (11 Files, 592 Pages/Sheets)**:
   - Click **Load Real NH-753B DPR (11 Files)** in the top bar (or empty-state hero).
   - Point out automatic classification of all 11 real NHAI volumes (Main Report, Pavement Design, Traffic Survey, Schedules A–D, TCS Drawings, Cost Estimate R4, Curve Reports) and **5 crisp, zero-false-positive findings**:
     - Click **`R-XDOC-004` | Wearing course (BC) thickness mismatch across documents**: Show side-by-side proof of **40 mm BC** in Pavement Design Report (`p.37`), Main Report Table 6-6 (`p.31`), and TCS Drawings (`p.2`) vs. **50 mm BC** in Schedule B Clause 5.2.2 (`p.25`). Click the evidence cards to jump directly to each highlighted PDF page!
     - Click **`R-XDOC-003` | Design speed differs (`80 vs. 100 km/h`)** and **`R-NUM-008` | Skipped Sub-Estimate No. 7 in `RECAP (HAM)`** (`Cost Estimate R4`, `p.2`).

3. **1:25–2:20 | Track 2 — NH-48 QA Suite & Deterministic IRC Physics (`19 Findings`)**:
   - Click **New Project** (e.g., `NH-48 QA Verification`), then click **Load NH-48 QA Suite** (6 PDFs + 1 Excel BOQ) to demonstrate sub-second processing (`< 350 ms`) and all **39 IRC/MoRTH rules** firing:
     - **Volumetric BOQ DBM check (`R-PHYS-001`)**: `41.2 km × 14 m × 0.10 m = 57,680 cum` vs. BOQ `72,500 cum`.
     - **Hydrology Rational Formula (`R-PHYS-002`)**, **Manning's Culvert Hydraulic Deficit (`R-PHYS-003`)**, and **VUP 4.8 m Clearance (`R-PHYS-006`)**.
   - Switch to **1D Chainage Corridor Twin** tab to show conflicts pinned along `km 12+000` to `km 54+500`.

4. **2:20–3:00 | Human-in-the-Loop Sign-Off, Dossier Export & QA Benchmark**:
   - Accept an observation with an NHAI appraisal remark, then click **PDF Dossier** (or **CSV** / **HTML**) to download the audit-ready NHAI Review Dossier.
   - Switch to **QA Benchmark & Audit Log** tab to highlight **100% Parameter Recall**, **100% Finding Recall**, **100% Evidence-Link Accuracy**, and the immutable audit trail.
