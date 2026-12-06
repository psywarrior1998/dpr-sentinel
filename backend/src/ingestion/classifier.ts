import type { DocumentType } from '../types/domain.js';

interface ClassificationSignal {
  type: DocumentType;
  filePatterns: RegExp[];
  contentPatterns: RegExp[];
  weight: number;
}

const SIGNALS: ClassificationSignal[] = [
  {
    type: 'main_report',
    filePatterns: [/main[\s_-]*report/i, /dpr[\s_-]*main/i, /draft[\s_-]*dpr/i, /vol(?:ume)?[\s_-]*1/i, /executive[\s_-]*summary/i],
    contentPatterns: [
      /salient\s+features/i,
      /executive\s+summary/i,
      /detailed\s+project\s+report/i,
      /project\s+background/i,
      /project\s+overview/i,
      /volume[\s-]*i\b/i,
    ],
    weight: 1.0,
  },
  {
    type: 'design_report',
    filePatterns: [/design[\s_-]*report/i, /pavement/i, /geometric/i, /curve[\s_-]*report/i, /schedule[\s_-]*b\b/i],
    contentPatterns: [
      /pavement\s+design/i,
      /geometric\s+design/i,
      /irc\s*:\s*37/i,
      /design\s+traffic\s*\(?msa\)?/i,
      /stopping\s+sight\s+distance/i,
      /bituminous\s+macadam|dbm/i,
      /horizontal\s+alignment\s+report/i,
      /minimum\s+k\s+for\s+stopping/i,
    ],
    weight: 1.0,
  },
  {
    type: 'drainage_report',
    filePatterns: [/drain/i, /hydrolog/i, /culvert/i],
    contentPatterns: [
      /hydrology/i,
      /catchment\s+area/i,
      /rainfall\s+intensity/i,
      /rational\s+method/i,
      /design\s+discharge/i,
      /box\s+culvert|pipe\s+culvert/i,
    ],
    weight: 1.0,
  },
  {
    type: 'structures_report',
    filePatterns: [/structur/i, /bridge/i, /gad/i, /rob/i, /schedule[\s_-]*c\b/i],
    contentPatterns: [
      /major\s+bridge/i,
      /minor\s+bridge/i,
      /vehicular\s+underpass|vup/i,
      /rail\s+over\s+bridge|rob/i,
      /irc\s*:\s*6/i,
      /vertical\s+clearance/i,
      /project\s+facilities/i,
    ],
    weight: 1.0,
  },
  {
    type: 'materials_report',
    filePatterns: [/material/i, /geotech/i, /soil/i, /cbr/i],
    contentPatterns: [
      /soil\s+investigation/i,
      /soaked\s+cbr|california\s+bearing\s+ratio/i,
      /borrow\s+area/i,
      /quarry\s+chart/i,
      /aggregate\s+impact/i,
    ],
    weight: 1.0,
  },
  {
    type: 'traffic_report',
    filePatterns: [/traffic/i, /aadt/i, /pcu/i],
    contentPatterns: [
      /traffic\s+survey/i,
      /classified\s+volume\s+count|atcc/i,
      /\baadt\b/i,
      /\bpcu\b/i,
      /traffic\s+forecast/i,
      /level\s+of\s+service/i,
    ],
    weight: 1.0,
  },
  {
    type: 'boq',
    filePatterns: [/boq/i, /bill[\s_-]*of[\s_-]*quant/i, /cost[\s_-]*est/i, /abstract/i],
    contentPatterns: [
      /bill\s+of\s+quantities/i,
      /abstract\s+of\s+cost/i,
      /recapulation\s+sheet|recap\s*\(/i,
      /normative\s+cost\s+comparison/i,
      /item\s+(?:no|code)/i,
      /\bquantity\b.*\brate\b.*\bamount\b/i,
      /\bcum\b|\bsqm\b|\bcrore\b/i,
    ],
    weight: 1.05,
  },
  {
    type: 'drawings',
    filePatterns: [/drawing/i, /tcs/i, /cross[\s_-]*section/i, /l[\s_-]*section/i, /plan[\s_-]*profile/i, /strip/i],
    contentPatterns: [
      /typical\s+cross\s+section/i,
      /tcs\s*[-\s]*(?:i|ii|iii|1|2|3|4)/i,
      /l-?section|plan\s+and\s+profile/i,
      /general\s+arrangement\s+drawing/i,
      /right\s+of\s+way|prow/i,
      /scale\s*[:=]\s*1\s*:/i,
    ],
    weight: 1.0,
  },
  {
    type: 'environment_report',
    filePatterns: [/env/i, /eia/i, /emp/i, /forest/i],
    contentPatterns: [
      /environmental\s+impact/i,
      /environmental\s+management\s+plan/i,
      /forest\s+clearance/i,
      /wildlife\s+clearance/i,
      /tree\s+felling/i,
    ],
    weight: 1.0,
  },
  {
    type: 'land_acquisition',
    filePatterns: [/land/i, /\bla\b/i, /row/i, /khasra/i, /schedule[\s_-]*a\b/i],
    contentPatterns: [
      /land\s+acquisition/i,
      /notification\s+3[ad]/i,
      /khasra/i,
      /right\s+of\s+way\s+schedule/i,
      /site\s+of\s+the\s+project/i,
    ],
    weight: 1.0,
  },
  {
    type: 'checklist',
    filePatterns: [/checklist/i, /stage[\s_-]*1/i, /inception/i, /schedule[\s_-]*d\b/i],
    contentPatterns: [/dpr\s+checklist/i, /stage\s+i\s+submission/i, /compliance\s+checklist/i, /specifications\s+and\s+standards/i],
    weight: 1.0,
  },
  {
    type: 'annexure',
    filePatterns: [/annex/i, /appendix/i, /attach/i],
    contentPatterns: [/annexure\s*[-\s]*[ivx\d]+/i, /appendix\s*[-\s]*[a-z\d]+/i],
    weight: 0.75,
  },
];

export function classifyDocument(
  fileName: string,
  sampleText: string
): {
  documentType: DocumentType;
  confidence: number;
  signals: string[];
  needsReview: boolean;
} {
  const preview = sampleText.slice(0, 12000);
  let bestType: DocumentType = 'unknown';
  let bestScore = 0;
  let bestSignals: string[] = [];

  for (const sig of SIGNALS) {
    let score = 0;
    const matched: string[] = [];

    for (const fp of sig.filePatterns) {
      if (fp.test(fileName)) {
        score += 0.42 * sig.weight;
        matched.push(`filename:${fp.source}`);
      }
    }

    let contentHits = 0;
    for (const cp of sig.contentPatterns) {
      if (cp.test(preview)) {
        contentHits += 1;
        matched.push(`content:${cp.source}`);
      }
    }
    if (contentHits > 0) {
      score += Math.min(0.62, contentHits * 0.18) * sig.weight;
    }

    if (score > bestScore) {
      bestScore = score;
      bestType = sig.type;
      bestSignals = matched;
    }
  }

  const confidence = Number(Math.min(0.99, bestScore).toFixed(2));
  if (confidence < 0.35) {
    return {
      documentType: 'unknown',
      confidence,
      signals: bestSignals,
      needsReview: true,
    };
  }

  return {
    documentType: bestType,
    confidence,
    signals: bestSignals,
    needsReview: confidence < 0.65,
  };
}
