import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');
const OUT_DIR = path.join(ROOT_DIR, 'sample_dpr');

fs.mkdirSync(OUT_DIR, { recursive: true });

function writePdf(
  fileName: string,
  buildFn: (doc: InstanceType<typeof PDFDocument>) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const outPath = path.join(OUT_DIR, fileName);
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);
    buildFn(doc);
    doc.end();
    stream.on('finish', () => resolve(outPath));
    stream.on('error', reject);
  });
}

function drawTable(
  doc: InstanceType<typeof PDFDocument>,
  headers: string[],
  rows: string[][],
  colWidths: number[]
) {
  const startX = 48;
  let y = doc.y + 6;
  const rowH = 22;

  const drawRow = (cells: string[], isHeader: boolean) => {
    let x = startX;
    if (y > 740) {
      doc.addPage();
      y = 55;
    }
    if (isHeader) {
      doc.rect(startX, y, colWidths.reduce((a, b) => a + b, 0), rowH).fill('#e2e8f0');
    }
    doc.fillColor('#0f172a').font(isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.8);
    cells.forEach((cell, i) => {
      doc.rect(x, y, colWidths[i], rowH).stroke('#94a3b8');
      doc.text(cell, x + 5, y + 6, { width: colWidths[i] - 10, ellipsis: true });
      x += colWidths[i];
    });
    y += rowH;
  };

  drawRow(headers, true);
  for (const r of rows) drawRow(r, false);
  doc.y = y + 10;
}

export async function generateAllSampleDprFiles(): Promise<string[]> {
  const files: string[] = [];

  // 1. Main DPR Report
  files.push(
    await writePdf('01_Main_DPR_Report.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(16).text('NATIONAL HIGHWAYS AUTHORITY OF INDIA (NHAI)');
      doc.fontSize(13).text('DETAILED PROJECT REPORT — VOLUME I: MAIN REPORT');
      doc.font('Helvetica').fontSize(10).moveDown(0.5);
      doc.text('Project: Four-Laning of Pune - Satara Section of NH-48 (km 12+000 to km 54+500)');
      doc.text('National Highway: NH-48 | State: Maharashtra | Revision: R2');
      doc.text('Prepared by: Highway InfraConsult Pvt. Ltd. | Checked by: Senior Highway Engineer | Approved by: Team Leader');
      doc.moveDown(1);

      doc.font('Helvetica-Bold').fontSize(12).text('1.1 Executive Summary & Salient Features');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      doc.text('The proposed project covers four-laning with paved shoulders of NH-48 from km 12+000 to km 54+500 in Maharashtra.');
      doc.moveDown(0.4);
      drawTable(
        doc,
        ['Salient Parameter', 'Specification', 'Remarks'],
        [
          ['National Highway', 'NH-48', 'Pune - Satara Corridor'],
          ['Start Chainage', 'km 12+000', 'Existing Junction'],
          ['End Chainage', 'km 54+500', 'Satara Bypass Tie-in'],
          ['Total Project Length', '42.5 km', 'Plain & Rolling Terrain'],
          ['Configuration', '4-lane', 'Divided Carriageway (IRC:SP:84)'],
          ['Design Speed', '100 km/h', 'Ruling Speed'],
          ['Proposed Right of Way', '60 m', 'Schedule A'],
          ['Total Civil Cost', 'INR 425.00 Crore', 'Excluding Land Acquisition'],
        ],
        [180, 150, 170]
      );

      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).text('2.1 Traffic Survey & Forecast Summary');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      doc.text('7-day classified volume count (ATCC) conducted at km 28+000 indicates high commercial corridor demand.');
      doc.text('Base Year AADT: 18,500 vehicles/day');
      doc.text('Design Year AADT: 34,200 vehicles/day');
      doc.text('Traffic Growth Rate: 6.5%');
      doc.text('Design Traffic: 45 MSA');
      doc.moveDown(0.8);

      doc.font('Helvetica-Bold').fontSize(12).text('2.2 Structures & Land Acquisition Overview');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      doc.text('Major Bridges: 3 nos | Minor Bridges: 12 nos | Vehicular Underpasses: 2 nos | Total Culverts: 45 nos.');
      doc.text('Land Acquisition Notification 3A/3D covers 118.4 Ha across 14 villages for 60 m Right of Way.');
    })
  );

  // 2. Geometric & Pavement Design Report
  files.push(
    await writePdf('02_Geometric_and_Pavement_Design_Report.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(15).text('VOLUME II: GEOMETRIC & PAVEMENT DESIGN REPORT');
      doc.font('Helvetica').fontSize(10).text('Project: NH-48 Four-Laning | Revision: R2');
      doc.text('Prepared by: Pavement Design Unit | Checked by: Principal Designer');
      doc.moveDown(0.8);

      doc.font('Helvetica-Bold').fontSize(12).text('3.1 Geometric Design Basis (IRC:73 / IRC:SP:84)');
      doc.font('Helvetica').fontSize(10).moveDown(0.3);
      // Intentional discrepancy: 41.2 km vs 42.5 km in Main Report!
      doc.text('Project Length: 41.2 km');
      doc.text('Configuration: 4-lane');
      doc.text('Terrain Classification: Plain');
      doc.text('Ruling Design Speed: 100 km/h');
      doc.text('Lane Width: 3.5 m | Total Carriageway Width: 14.0 m | Paved Shoulder Width: 1.5 m');
      // Intentional physics violation: R_min = 210 m (< 357.9 m for 100 km/h) & SSD = 145 m (< 180 m)!
      doc.text('Minimum Horizontal Curve Radius: 210 m');
      doc.text('Stopping Sight Distance: 145 m');
      doc.text('Maximum Superelevation: 7.0%');

      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).text('3.2 Flexible Pavement Design (IRC:37-2018)');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      doc.text('Design Traffic: 45 MSA');
      // Intentional conflict: Materials lab says 6.5%, design assumes 8.0%
      doc.text('Design Subgrade CBR: 8.0%');
      doc.moveDown(0.4);
      drawTable(
        doc,
        ['Pavement Layer', 'Material Spec', 'Design Thickness'],
        [
          ['Wearing Course (BC)', 'VG-40 Bituminous Concrete', '40 mm'],
          ['Binder Course (DBM)', 'Dense Bituminous Macadam', '100 mm'],
          ['Base Course (WMM)', 'Wet Mix Macadam', '250 mm'],
          ['Sub-Base (GSB)', 'Granular Sub-Base Grading I', '200 mm'],
        ],
        [170, 200, 130]
      );
      doc.text('Bituminous Concrete thickness: 40 mm');
      doc.text('Dense Bituminous Macadam thickness: 100 mm');
      doc.text('Wet Mix Macadam thickness: 250 mm');
      doc.text('Granular Sub-Base thickness: 200 mm');
    })
  );

  // 3. Hydrology & Drainage Design Report
  files.push(
    await writePdf('03_Hydrology_and_Drainage_Report.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(15).text('VOLUME III: HYDROLOGY & DRAINAGE DESIGN REPORT');
      doc.font('Helvetica').fontSize(10).text('Project: NH-48 Four-Laning | Revision: R1');
      doc.moveDown(0.8);

      doc.font('Helvetica-Bold').fontSize(12).text('4.1 Catchment Hydrology (km 18+000 to km 26+000)');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      doc.text('Catchment Area: 12.4 sq km');
      doc.text('Design Rainfall Intensity: 85 mm/hr');
      doc.text('Runoff Coefficient (C): 0.65');
      // Intentional physics mismatch: Rational Q = 190.3 cumecs vs stated 24.6 cumecs!
      doc.text('Design Discharge: 24.6 cumecs');
      // Intentional Manning capacity deficit: 2x1.2x1.2 at 0.5% gives ~5.9 cumecs < 24.6 cumecs!
      doc.text('Proposed Culvert Size: 2 x 1.2 m x 1.2 m');
      doc.text('Bed Slope: 0.5%');
      doc.moveDown(0.6);

      doc.font('Helvetica-Bold').fontSize(12).text('4.2 Culvert Schedule (km 14+200 to km 32+000)');
      doc.font('Helvetica').fontSize(10).moveDown(0.3);
      // Intentional non-monotonic chainage regression: km 28+400 -> km 21+100!
      drawTable(
        doc,
        ['Chainage', 'Structure Type', 'Vent Size'],
        [
          ['km 14+200', 'Box Culvert', '1 x 2.0 m x 2.0 m'],
          ['km 28+400', 'Box Culvert', '2 x 1.2 m x 1.2 m'],
          ['km 21+100', 'Pipe Culvert', '1 x 1200 mm NP4'],
          ['km 32+000', 'Box Culvert', '2 x 1.5 m x 1.5 m'],
        ],
        [130, 180, 190]
      );
    })
  );

  // 4. Materials & Geotech Report
  files.push(
    await writePdf('04_Materials_and_Geotech_Report.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(15).text('VOLUME IV: MATERIALS & GEOTECHNICAL INVESTIGATION REPORT');
      doc.font('Helvetica').fontSize(10).text('Project: NH-48 Four-Laning | Revision: R2');
      doc.moveDown(0.8);

      doc.font('Helvetica-Bold').fontSize(12).text('5.1 Subgrade Soil Investigation & Soaked CBR Results');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      // Intentional CBR mismatch (6.5% vs 8.0% in Pavement Design!)
      doc.text('Laboratory 4-day Soaked CBR (90th percentile across km 12+000 to km 54+500):');
      doc.text('Soaked CBR: 6.5%');
      doc.moveDown(0.4);
      drawTable(
        doc,
        ['Chainage Stretch', 'Soil Classification', 'Soaked CBR'],
        [
          ['km 12+000 - km 30+000', 'CI (Silty Clay)', '6.5%'],
          ['km 30+000 - km 54+500', 'SC (Clayey Sand)', '6.8%'],
        ],
        [180, 180, 140]
      );
    })
  );

  // 5. Structures & GAD Schedule
  files.push(
    await writePdf('05_Structures_and_GAD_Schedule.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(15).text('VOLUME V: STRUCTURES & GENERAL ARRANGEMENT SCHEDULE');
      doc.font('Helvetica').fontSize(10).text('Project: NH-48 Four-Laning | Revision: R2');
      doc.moveDown(0.8);

      doc.font('Helvetica-Bold').fontSize(12).text('6.1 Structure Inventory & Clearances');
      doc.font('Helvetica').fontSize(10).moveDown(0.4);
      // Intentional count mismatch: 42 nos vs 45 nos in Main Report
      doc.text('Major Bridges: 3 nos | Minor Bridges: 12 nos | Vehicular Underpasses: 2 nos | Total Culverts: 42 nos.');
      // Intentional culvert size mismatch: 2 x 1.5 m x 1.5 m vs 2 x 1.2 m x 1.2 m in Drainage Report
      doc.text('Proposed Culvert Size: 2 x 1.5 m x 1.5 m');
      // Intentional clearance violation: 4.8 m < 5.5 m mandatory VUP headroom!
      doc.text('VUP at km 23+450 Vertical Clearance: 4.8 m');
      doc.moveDown(0.4);
      drawTable(
        doc,
        ['Chainage', 'Structure Type', 'Span / Vent', 'Vertical Clearance'],
        [
          ['km 18+200', 'Major Bridge', '4 x 30.0 m PSC', 'N/A'],
          ['km 23+450', 'VUP', '1 x 20.0 m Box', '4.8 m'],
          ['km 39+100', 'VUP', '1 x 20.0 m Box', '5.5 m'],
        ],
        [110, 130, 140, 120]
      );
    })
  );

  // 6. Typical Cross Sections (Drawings PDF with schematic vector drawing)
  files.push(
    await writePdf('06_Typical_Cross_Sections_Drawings.pdf', (doc) => {
      doc.font('Helvetica-Bold').fontSize(15).text('VOLUME VI: TYPICAL CROSS SECTION (TCS) DRAWINGS');
      doc.font('Helvetica').fontSize(10).text('DRAWING NO: NHAI/NH48/TCS-01 | Scale: 1:100 | Revision: R1');
      doc.moveDown(0.6);

      // Schematic Vector Cross Section Diagram
      const baseX = 70;
      const baseY = 230;
      doc.rect(baseX, baseY, 450, 12).fill('#1e293b'); // BC
      doc.rect(baseX, baseY + 12, 450, 22).fill('#475569'); // DBM
      doc.rect(baseX, baseY + 34, 450, 30).fill('#94a3b8'); // WMM
      doc.rect(baseX, baseY + 64, 450, 26).fill('#cbd5e1'); // GSB
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9);
      doc.text('TYPICAL CROSS SECTION (TCS-I): 6-lane Divided Carriageway (PROW: 60 m)', baseX, baseY - 22);
      doc.font('Helvetica').fontSize(8.5);
      doc.text('BC: 40 mm | DBM: 80 mm | WMM: 250 mm | GSB: 200 mm', baseX, baseY + 100);
      doc.text('Lane Width: 3.5 m | Total Carriageway Width: 14.0 m', baseX, baseY + 115);

      doc.y = baseY + 150;
      doc.font('Helvetica-Bold').fontSize(11).text('Drawing Legend & Pavement Crust Callouts');
      doc.font('Helvetica').fontSize(10).moveDown(0.3);
      // Intentional stale template error: 6-lane instead of 4-lane, and DBM 80 mm instead of 100 mm!
      doc.text('Configuration: 6-lane');
      doc.text('Dense Bituminous Macadam thickness: 80 mm');
      doc.text('Bituminous Concrete thickness: 40 mm');
      doc.text('Wet Mix Macadam thickness: 250 mm');
    })
  );

  // 7. Excel BOQ Workbook (with deliberate 80mm DBM description, inflated volume, and arithmetic error!)
  const boqRows = [
    ['Item Code', 'Description', 'Quantity', 'Unit', 'Rate (INR)', 'Amount (INR)'],
    ['3.01', 'Excavation for roadway and subgrade preparation', 145000, 'cum', 180, 26100000],
    ['4.01', 'Providing and laying 250 mm thick Wet Mix Macadam (WMM)', 144200, 'cum', 1450, 209090000],
    // Intentional contradiction: 80 mm DBM vs 100 mm in Design Report, AND 72,500 cum vs expected 57,680 cum!
    ['4.02', 'Providing and laying 80 mm thick Dense Bituminous Macadam (DBM)', 72500, 'cum', 4250, 308125000],
    // Intentional arithmetic error: 23,072 * 4,850 = 111,899,200 != 118,500,000!
    ['4.03', 'Providing and laying 40 mm thick Bituminous Concrete (BC)', 23072, 'cum', 4850, 118500000],
    ['5.01', 'RCC Box Culverts (45 nos across corridor)', 45, 'nos', 3500000, 157500000],
    ['ABSTRACT', 'Total Civil Cost: INR 448.50 Crore', '', '', '', ''],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(boqRows);
  XLSX.utils.book_append_sheet(wb, ws, 'BOQ_Highway');
  const xlsxPath = path.join(OUT_DIR, '07_BOQ_and_Cost_Estimate.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  files.push(xlsxPath);

  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  generateAllSampleDprFiles()
    .then((files) => {
      console.log(`Generated ${files.length} realistic NHAI sample DPR files in ${OUT_DIR}:`);
      for (const f of files) console.log(`  - ${path.basename(f)}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
