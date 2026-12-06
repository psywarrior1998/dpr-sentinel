import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  FileCheck2,
  FileSearch,
  FolderPlus,
  GitCompare,
  Layers,
  Map as MapIcon,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { PdfEvidenceViewer } from './components/PdfEvidenceViewer';
import type { EvidenceItem, Finding, ProjectBundle, ProjectRecord } from './types';

type TabKey = 'findings' | 'corridor' | 'checklist' | 'parameters' | 'rules' | 'qa';

interface RuleMeta {
  ruleId: string;
  ruleName: string;
  category: string;
  severity: string;
  reference?: string;
  logic: string;
  failureMessage: string;
  recommendation: string;
  enabled: boolean;
  isCustom?: boolean;
}

interface BenchmarkMetrics {
  timestamp: string;
  documentsProcessed: number;
  pagesProcessed: number;
  parametersExtracted: number;
  rulesExecuted: number;
  findingsDetected: number;
  parameterRecall: number;
  findingRecall: number;
  evidenceLinkAccuracy: number;
  completenessScore: number;
  endToEndLatencyMs: number;
}

const DOC_TYPES = [
  'main_report',
  'design_report',
  'drainage_report',
  'structures_report',
  'materials_report',
  'traffic_report',
  'boq',
  'drawings',
  'environment_report',
  'land_acquisition',
  'annexure',
  'checklist',
  'unknown',
];

const SEVERITY_STYLES: Record<string, string> = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  major: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  moderate: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  minor: 'bg-slate-500/20 text-slate-300 border-slate-600/40',
  informational: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
};

const STATUS_STYLES: Record<string, string> = {
  open: 'bg-slate-800 text-slate-300 border-slate-700',
  accepted: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  edited: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40',
  needs_clarification: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  rejected: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  resolved: 'bg-teal-500/15 text-teal-300 border-teal-500/40',
};

export default function App() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [bundle, setBundle] = useState<ProjectBundle | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('findings');
  const [loading, setLoading] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Findings filters & active selection
  const [sevFilter, setSevFilter] = useState<string>('all');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedFindingId, setSelectedFindingId] = useState<string>('');
  const [selectedEvidence, setSelectedEvidence] = useState<EvidenceItem | null>(null);

  // Reviewer editor state
  const [editComment, setEditComment] = useState('');
  const [editObservation, setEditObservation] = useState('');
  const [editAction, setEditAction] = useState('');

  // Search & Rules & Benchmark
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<
    Array<{ documentId: string; fileName: string; docType: string; pageNumber: number; sectionPath: string; snippet: string }>
  >([]);
  const [rules, setRules] = useState<RuleMeta[]>([]);
  const [benchmark, setBenchmark] = useState<BenchmarkMetrics | null>(null);

  // New Project Modal
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('NH-48 Pune-Satara Four-Laning');
  const [newProjNh, setNewProjNh] = useState('NH-48');
  const [newProjState, setNewProjState] = useState('Maharashtra');
  const [newProjType, setNewProjType] = useState('four_laning');

  // Optional LLM config
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmEnabled, setLlmEnabled] = useState(false);

  // Custom rule state
  const [customRuleName, setCustomRuleName] = useState('');
  const [customParamKey, setCustomParamKey] = useState('subgrade_cbr_percent');
  const [customOp, setCustomOp] = useState<'gte' | 'lte' | 'gt' | 'lt' | 'eq'>('gte');
  const [customThreshold, setCustomThreshold] = useState('8');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRulesAndBenchmark = async () => {
    const [rRes, bRes] = await Promise.all([fetch('/api/rules'), fetch('/api/benchmark')]);
    if (rRes.ok) {
      const rJson = await rRes.json();
      setRules(rJson.rules ?? []);
    }
    if (bRes.ok) {
      const bJson = await bRes.json();
      setBenchmark(bJson.benchmark ?? null);
    }
  };

  const loadProjectBundle = async (projectId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}`);
      if (res.ok) {
        const data = (await res.json()) as ProjectBundle;
        setBundle(data);
        if (data.findings.length > 0) {
          setSelectedFindingId(data.findings[0].findingId);
        } else {
          setSelectedFindingId('');
          setSelectedEvidence(null);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const bootstrap = async () => {
    await loadRulesAndBenchmark();
    const res = await fetch('/api/projects');
    const data = (await res.json()) as { projects: ProjectRecord[] };
    if (data.projects.length > 0) {
      setProjects(data.projects);
      setActiveProjectId(data.projects[0].projectId);
      await loadProjectBundle(data.projects[0].projectId);
    } else {
      // Auto-create initial NHAI workspace project
      const createRes = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: 'NH-753B Four-Laning (GJ/MH Border – Sagbara – Dediapada – Netrang)',
          nhNumber: 'NH-753B',
          state: 'Gujarat',
          projectType: 'four_laning',
        }),
      });
      const created = await createRes.json();
      setProjects([created.project]);
      setActiveProjectId(created.project.projectId);
      await loadProjectBundle(created.project.projectId);
    }
  };

  useEffect(() => {
    bootstrap();
  }, []);

  const filteredFindings = useMemo(() => {
    if (!bundle) return [];
    return bundle.findings.filter((f) => {
      if (sevFilter !== 'all' && f.severity !== sevFilter) return false;
      if (catFilter !== 'all' && f.category !== catFilter) return false;
      if (statusFilter !== 'all' && f.reviewStatus !== statusFilter) return false;
      return true;
    });
  }, [bundle, sevFilter, catFilter, statusFilter]);

  const activeFinding: Finding | null = useMemo(() => {
    if (!bundle) return null;
    return (
      filteredFindings.find((f) => f.findingId === selectedFindingId) ??
      filteredFindings[0] ??
      null
    );
  }, [bundle, filteredFindings, selectedFindingId]);

  useEffect(() => {
    if (activeFinding) {
      setEditComment(activeFinding.reviewerComment || '');
      setEditObservation(activeFinding.description || '');
      setEditAction(activeFinding.recommendedAction || '');
      setSelectedEvidence(activeFinding.evidence[0] ?? null);
    } else {
      setSelectedEvidence(null);
    }
  }, [activeFinding?.findingId]);

  const handleLoadNh753b = async () => {
    if (!activeProjectId) return;
    setLoading(true);
    setStatusBanner(
      'Ingesting official NHAI NH-753B DPR package (9 PDFs + Cost Estimate + Curve Reports, 592 pages/sheets)...'
    );
    try {
      const res = await fetch(`/api/projects/${activeProjectId}/load-nh753b`, { method: 'POST' });
      const data = await res.json();
      if (data.bundle) {
        setBundle(data.bundle);
        setProjects((prev) =>
          prev.map((p) => (p.projectId === data.bundle.project.projectId ? data.bundle.project : p))
        );
        setStatusBanner(
          `Processed real NH-753B DPR: ${data.bundle.documents.length} documents (${data.bundle.totalPages} pages/sheets) in ${data.bundle.processingMs} ms — extracted ${data.bundle.parameters.length} parameters & ${data.bundle.findings.length} evidence-backed findings.`
        );
      } else if (data.error) {
        setStatusBanner(`Error: ${data.error}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSampleDpr = async () => {
    if (!activeProjectId) return;
    setLoading(true);
    setStatusBanner('Ingesting 7-volume NHAI NH-48 DPR package & executing IRC physics rules...');
    try {
      const res = await fetch(`/api/projects/${activeProjectId}/load-sample`, { method: 'POST' });
      const data = await res.json();
      if (data.bundle) {
        setBundle(data.bundle);
        setStatusBanner(
          `Processed ${data.bundle.documents.length} documents (${data.bundle.totalPages} pages) in ${data.bundle.processingMs} ms — detected ${data.bundle.findings.length} evidence-backed findings.`
        );
      } else if (data.error) {
        setStatusBanner(`Error: ${data.error}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !activeProjectId) return;
    setLoading(true);
    setStatusBanner(`Uploading and parsing ${fileList.length} DPR document(s)...`);
    try {
      const form = new FormData();
      Array.from(fileList).forEach((f) => form.append('files', f));
      const res = await fetch(`/api/projects/${activeProjectId}/upload`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (data.bundle) {
        setBundle(data.bundle);
        setStatusBanner(
          `Ingested ${data.ingested?.length ?? fileList.length} file(s). Total findings: ${data.bundle.findings.length}.`
        );
      } else if (data.error) {
        setStatusBanner(`Upload error: ${data.error}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRevalidate = async () => {
    if (!activeProjectId) return;
    setLoading(true);
    setStatusBanner('Re-running deterministic IRC validation rules...');
    try {
      const res = await fetch(`/api/projects/${activeProjectId}/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llmConfig: {
            enabled: llmEnabled && Boolean(llmApiKey.trim()),
            provider: llmEnabled && llmApiKey.trim() ? 'gemini' : 'none',
            model: 'gemini-2.0-flash',
            apiKey: llmApiKey.trim(),
          },
        }),
      });
      const data = await res.json();
      if (data.bundle) {
        setBundle(data.bundle);
        setStatusBanner(`Validation complete in ${data.bundle.processingMs} ms (${data.bundle.llmMode}).`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleReviewerAction = async (
    findingId: string,
    reviewStatus: Finding['reviewStatus']
  ) => {
    const res = await fetch(`/api/findings/${findingId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reviewStatus,
        reviewerComment: editComment,
        description: editObservation,
        recommendedAction: editAction,
      }),
    });
    if (res.ok && activeProjectId) {
      await loadProjectBundle(activeProjectId);
      setSelectedFindingId(findingId);
      setStatusBanner(`Finding ${findingId} marked as ${reviewStatus.toUpperCase()}.`);
    }
  };

  const handleCreateProject = async () => {
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName: newProjName,
        nhNumber: newProjNh,
        state: newProjState,
        projectType: newProjType,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setProjects((prev) => [data.project, ...prev]);
      setActiveProjectId(data.project.projectId);
      setShowNewProject(false);
      await loadProjectBundle(data.project.projectId);
    }
  };

  const handleDocTypeOverride = async (documentId: string, documentType: string) => {
    const res = await fetch(`/api/documents/${documentId}/type`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentType }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.bundle) setBundle(data.bundle);
    }
  };

  const handleSearch = async () => {
    if (!activeProjectId || !searchQuery.trim()) return;
    const res = await fetch(
      `/api/projects/${activeProjectId}/search?q=${encodeURIComponent(searchQuery.trim())}`
    );
    if (res.ok) {
      const data = await res.json();
      setSearchHits(data.hits ?? []);
    }
  };

  const handleAddCustomRule = async () => {
    if (!customRuleName.trim()) return;
    const ruleId = `R-CUST-${String(rules.length + 1).padStart(3, '0')}`;
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ruleId,
        ruleName: customRuleName,
        category: 'custom_engineering',
        severity: 'major',
        reference: 'Project-Specific NHAI Review Rule',
        logic: `${customParamKey} must satisfy ${customOp} ${customThreshold}`,
        failureMessage: `${customRuleName} failed threshold (${customOp} ${customThreshold})`,
        recommendation: `Verify ${customParamKey} against custom project specification.`,
        enabled: true,
        config: {
          parameterKey: customParamKey,
          operator: customOp,
          threshold: Number(customThreshold),
        },
      }),
    });
    if (res.ok) {
      setCustomRuleName('');
      await loadRulesAndBenchmark();
      await handleRevalidate();
    }
  };

  const critCount = bundle?.findings.filter((f) => f.severity === 'critical').length ?? 0;
  const majorCount = bundle?.findings.filter((f) => f.severity === 'major').length ?? 0;
  const modCount = bundle?.findings.filter((f) => f.severity === 'moderate').length ?? 0;
  const reviewedCount =
    bundle?.findings.filter((f) => f.reviewStatus !== 'open').length ?? 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navigation & Command Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-slate-950 shadow-lg shadow-amber-500/20">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">DPR Sentinel</h1>
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  NHAI Hackathon 8.0 • v2.0
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Chainage-Aware Highway Digital Twin & Deterministic IRC/MoRTH Validator
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeProjectId}
              onChange={(e) => {
                setActiveProjectId(e.target.value);
                loadProjectBundle(e.target.value);
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.projectId} value={p.projectId}>
                  {p.nhNumber} — {p.projectName}
                </option>
              ))}
            </select>

            <button
              onClick={() => setShowNewProject(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <FolderPlus className="h-3.5 w-3.5 text-amber-400" /> New Project
            </button>

            <button
              onClick={handleLoadNh753b}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" /> Load Real NH-753B DPR (11 Files)
            </button>

            <button
              onClick={handleLoadSampleDpr}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
            >
              Load NH-48 QA Suite
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files)}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" /> Upload DPR PDFs / BOQ
            </button>

            <button
              onClick={handleRevalidate}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Play className="h-3.5 w-3.5 text-emerald-400" /> Re-run Rules
            </button>

            {bundle && bundle.documents.length > 0 && (
              <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                <a
                  href={`/api/projects/${bundle.project.projectId}/export?format=pdf`}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-slate-800"
                  title="Download NHAI PDF Review Dossier"
                >
                  <Download className="h-3.5 w-3.5" /> PDF Dossier
                </a>
                <a
                  href={`/api/projects/${bundle.project.projectId}/export?format=csv`}
                  className="rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  title="Download Observation Register CSV"
                >
                  CSV
                </a>
                <a
                  href={`/api/projects/${bundle.project.projectId}/export?format=html`}
                  className="rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  title="Download HTML Dossier"
                >
                  HTML
                </a>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-4 space-y-4">
        {statusBanner && (
          <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
            <span>{statusBanner}</span>
            <button onClick={() => setStatusBanner(null)} className="text-amber-300 hover:text-white">
              Dismiss
            </button>
          </div>
        )}

        {/* Executive KPI Cards */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Completeness</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-emerald-400">{bundle?.completenessScore ?? 0}%</span>
              <span className="text-xs text-slate-400">NHAI Checklist</span>
            </div>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-rose-300">Critical Risks</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-rose-400">{critCount}</span>
              <span className="text-xs text-rose-300/70">Blockers</span>
            </div>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-amber-300">Major Issues</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-amber-400">{majorCount}</span>
              <span className="text-xs text-amber-300/70">Clarifications</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Documents / Pages</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-white">{bundle?.documents.length ?? 0}</span>
              <span className="text-xs text-slate-400">/ {bundle?.totalPages ?? 0} pages</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Parameters / Rules</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-sky-400">{bundle?.parameters.length ?? 0}</span>
              <span className="text-xs text-slate-400">/ {bundle?.rulesExecuted ?? 0} rules</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Reviewer Progress</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-indigo-400">
                {reviewedCount}/{bundle?.findings.length ?? 0}
              </span>
              <span className="text-xs text-slate-400">{modCount} moderate</span>
            </div>
          </div>
        </div>

        {/* Workspace Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-2">
          {[
            { id: 'findings', label: 'Findings & Evidence Workbench', icon: ShieldAlert },
            { id: 'corridor', label: '1D Chainage Corridor Twin', icon: MapIcon },
            { id: 'checklist', label: 'NHAI Checklist & Docs', icon: ClipboardCheck },
            { id: 'parameters', label: 'Parameters, Search & BOQ', icon: Database },
            { id: 'rules', label: 'IRC Rules & Tolerances', icon: Settings2 },
            { id: 'qa', label: 'QA Benchmark & Audit Log', icon: Award },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as TabKey)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Empty State */}
        {bundle && bundle.documents.length === 0 && activeTab !== 'qa' && activeTab !== 'rules' && (
          <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-amber-400" />
            <h2 className="mt-3 text-lg font-bold text-white">No DPR Package Loaded Yet</h2>
            <p className="mx-auto mt-1 max-w-xl text-sm text-slate-400">
              Upload a real National Highway DPR package (Main Report, Design Report, Drainage, Materials,
              Structures, TCS Drawings, Excel/PDF BOQ) or launch our 7-volume NH-48 Sample DPR with embedded
              IRC/MoRTH discrepancies.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                onClick={handleLoadNh753b}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" /> Load Official NH-753B DPR (11 Files, 500+ Pages)
              </button>
              <button
                onClick={handleLoadSampleDpr}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-5 py-2.5 text-sm font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
              >
                Load NH-48 Synthetic QA Package
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700"
              >
                <Upload className="h-4 w-4" /> Upload Your DPR Files
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: FINDINGS & EVIDENCE WORKBENCH */}
        {activeTab === 'findings' && bundle && bundle.documents.length > 0 && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Column: Filterable Findings Queue */}
            <div className="lg:col-span-5 flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
              <div className="border-b border-slate-800 bg-slate-900 p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={sevFilter}
                    onChange={(e) => setSevFilter(e.target.value)}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value="all">All Severities ({bundle.findings.length})</option>
                    <option value="critical">Critical ({critCount})</option>
                    <option value="major">Major ({majorCount})</option>
                    <option value="moderate">Moderate ({modCount})</option>
                  </select>
                  <select
                    value={catFilter}
                    onChange={(e) => setCatFilter(e.target.value)}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value="all">All Categories</option>
                    <option value="cross_document_consistency">Cross-Doc Consistency</option>
                    <option value="technical_physics">IRC Technical Physics</option>
                    <option value="numerical_sanity">Numerical Sanity</option>
                    <option value="completeness">Completeness</option>
                  </select>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value="all">All Statuses</option>
                    <option value="open">Open</option>
                    <option value="accepted">Accepted</option>
                    <option value="needs_clarification">Needs Clarification</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <div className="max-h-[820px] divide-y divide-slate-800/80 overflow-y-auto">
                {filteredFindings.map((f) => {
                  const isSelected = activeFinding?.findingId === f.findingId;
                  return (
                    <button
                      key={f.findingId}
                      onClick={() => setSelectedFindingId(f.findingId)}
                      className={`w-full text-left p-3.5 transition hover:bg-slate-800/50 ${
                        isSelected ? 'bg-slate-800/80 border-l-4 border-l-amber-400' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              SEVERITY_STYLES[f.severity] ?? ''
                            }`}
                          >
                            {f.severity}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">{f.ruleId}</span>
                        </div>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                            STATUS_STYLES[f.reviewStatus] ?? ''
                          }`}
                        >
                          {f.reviewStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-semibold text-white">{f.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span>{f.evidence.length} evidence link(s)</span>
                        <span>•</span>
                        <span>Conf: {Math.round(f.confidence * 100)}%</span>
                        {f.chainageStartKm !== null && (
                          <>
                            <span>•</span>
                            <span className="text-amber-300">km {f.chainageStartKm.toFixed(1)}</span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
                {filteredFindings.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No findings match current filters.
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Evidence Workbench & Live PDF Highlighter */}
            <div className="lg:col-span-7 space-y-4">
              {activeFinding ? (
                <>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded border px-2 py-0.5 text-xs font-bold uppercase ${
                              SEVERITY_STYLES[activeFinding.severity]
                            }`}
                          >
                            {activeFinding.severity}
                          </span>
                          <span className="font-mono text-xs text-amber-300">{activeFinding.ruleId}</span>
                          <span className="text-xs text-slate-400">
                            • {activeFinding.applicableReference}
                          </span>
                        </div>
                        <h2 className="mt-1.5 text-lg font-bold text-white">{activeFinding.title}</h2>
                      </div>
                      <span className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300">
                        Confidence: <strong>{Math.round(activeFinding.confidence * 100)}%</strong>
                      </span>
                    </div>

                    <p className="text-sm text-slate-200 leading-relaxed">{activeFinding.description}</p>

                    {activeFinding.formulaTrace && (
                      <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/30 px-3 py-2 font-mono text-xs text-indigo-200">
                        <span className="font-semibold text-indigo-300">Engineering Trace: </span>
                        {activeFinding.formulaTrace}
                      </div>
                    )}

                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs text-slate-300">
                      <strong className="text-slate-100">Why it matters: </strong>
                      {activeFinding.whyItMatters}
                    </div>

                    {/* Side-by-Side Clickable Evidence Cards */}
                    <div>
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        <GitCompare className="h-3.5 w-3.5 text-amber-400" />
                        Source Evidence Comparison (Click to inspect PDF page)
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {activeFinding.evidence.map((ev, idx) => {
                          const isSelectedEv =
                            selectedEvidence?.documentId === ev.documentId &&
                            selectedEvidence?.page === ev.page &&
                            selectedEvidence?.snippet === ev.snippet;
                          return (
                            <button
                              key={idx}
                              onClick={() => setSelectedEvidence(ev)}
                              className={`text-left rounded-lg border p-2.5 transition ${
                                isSelectedEv
                                  ? 'border-amber-400 bg-amber-500/10'
                                  : 'border-slate-800 bg-slate-950/70 hover:border-slate-600'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold text-amber-300 truncate">
                                  {ev.fileName}
                                </span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                                  p.{ev.page}
                                </span>
                              </div>
                              <div className="mt-1 text-xs font-bold text-white">
                                {ev.extractedValue}
                              </div>
                              <div className="mt-1 line-clamp-2 font-mono text-[11px] text-slate-400">
                                "{ev.snippet}"
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Live PDF / Spreadsheet Evidence Highlighter */}
                  <PdfEvidenceViewer evidence={selectedEvidence} />

                  {/* Human-in-the-Loop Reviewer Action Panel */}
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      NHAI Reviewer Observation Editor & Sign-Off
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="text-[11px] text-slate-400">Observation Text</label>
                        <textarea
                          rows={2}
                          value={editObservation}
                          onChange={(e) => setEditObservation(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-400">Recommended Action</label>
                        <textarea
                          rows={2}
                          value={editAction}
                          onChange={(e) => setEditAction(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400">Reviewer Note / Appraisal Remark</label>
                      <input
                        type="text"
                        placeholder="Add clarification request or justification..."
                        value={editComment}
                        onChange={(e) => setEditComment(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => handleReviewerAction(activeFinding.findingId, 'accepted')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Accept Observation
                      </button>
                      <button
                        onClick={() => handleReviewerAction(activeFinding.findingId, 'edited')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                      >
                        Save Edits
                      </button>
                      <button
                        onClick={() =>
                          handleReviewerAction(activeFinding.findingId, 'needs_clarification')
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" /> Request Consultant Clarification
                      </button>
                      <button
                        onClick={() => handleReviewerAction(activeFinding.findingId, 'rejected')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject / N/A
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  Select a finding on the left to view evidence and audit details.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: 1D CHAINAGE CORRIDOR DIGITAL TWIN */}
        {activeTab === 'corridor' && bundle && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white">
                  1D Linear Highway Corridor Twin ({bundle.project.nhNumber})
                </h2>
                <p className="text-xs text-slate-400">
                  Cross-volume parameter & conflict alignment across homogeneous chainage stretches
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> Consistent
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-300">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Conflict / IRC Violation
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="min-w-[820px] grid grid-cols-5 gap-3">
                {bundle.chainageCorridor.map((seg, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2.5"
                  >
                    <div className="border-b border-slate-800 pb-2">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Stretch {idx + 1}
                      </div>
                      <div className="text-xs font-bold text-amber-300">{seg.label}</div>
                    </div>
                    <div className="space-y-1.5">
                      {seg.sources.map((src, sIdx) => (
                        <div
                          key={sIdx}
                          className={`rounded-lg border p-2 text-[11px] ${
                            src.status === 'conflict'
                              ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                              : 'border-emerald-500/20 bg-emerald-950/15 text-emerald-200'
                          }`}
                        >
                          <div className="font-semibold truncate">{src.docType.replace('_', ' ')}</div>
                          <div className="text-[10px] opacity-85 line-clamp-2">{src.details}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: NHAI CHECKLIST & DOCUMENT MAP */}
        {activeTab === 'checklist' && bundle && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <h2 className="text-sm font-bold text-white">Uploaded DPR Document Map</h2>
              <div className="space-y-2">
                {bundle.documents.map((d) => (
                  <div
                    key={d.documentId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">{d.fileName}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {d.pageCount} page(s) • Conf: {Math.round(d.classificationConfidence * 100)}% •
                        Rev: {d.revision ?? 'N/A'} • SHA: {d.sha256.slice(0, 10)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {d.needsReview && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          Needs Review
                        </span>
                      )}
                      <select
                        value={d.documentType}
                        onChange={(e) => handleDocTypeOverride(d.documentId, e.target.value)}
                        className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                      >
                        {DOC_TYPES.map((dt) => (
                          <option key={dt} value={dt}>
                            {dt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white">NHAI Stage-DPR Completeness Checklist</h2>
                <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300">
                  Score: {bundle.completenessScore}%
                </span>
              </div>
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {bundle.checklist.map((c) => (
                  <div
                    key={c.ruleId}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">
                        <span className="mr-1.5 font-mono text-slate-400">{c.ruleId}</span>
                        {c.itemName}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{c.details}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        c.status === 'present'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : c.status === 'partial'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: PARAMETERS, FULL-TEXT SEARCH & BOQ AUDIT */}
        {activeTab === 'parameters' && bundle && (
          <div className="space-y-4">
            {/* Cross-Document Search */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <FileSearch className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">Cross-Document Keyword Search</h2>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                  placeholder="Search across all DPR pages (e.g., DBM, 23+450, CBR, culvert)..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
                />
                <button
                  onClick={handleSearch}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Search className="h-3.5 w-3.5" /> Search
                </button>
              </div>
              {searchHits.length > 0 && (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2 max-h-56 overflow-y-auto">
                  {searchHits.map((h, i) => (
                    <div key={i} className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-xs">
                      <div className="font-semibold text-amber-300">
                        {h.fileName} — p.{h.pageNumber} ({h.sectionPath})
                      </div>
                      <div className="mt-1 text-[11px] text-slate-300">...{h.snippet}...</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Extracted Parameters Table */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <h2 className="text-sm font-bold text-white">
                Extracted Engineering Knowledge Graph ({bundle.parameters.length} Parameters)
              </h2>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-950 text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="p-2">Parameter</th>
                      <th className="p-2">Normalized Value</th>
                      <th className="p-2">Source File</th>
                      <th className="p-2">Page</th>
                      <th className="p-2">Method</th>
                      <th className="p-2">Conf</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {bundle.parameters.map((p) => (
                      <tr key={p.parameterId} className="hover:bg-slate-800/40">
                        <td className="p-2 font-mono text-amber-300">{p.parameterKey}</td>
                        <td className="p-2 font-semibold text-white">
                          {String(p.normalizedValue)} {p.normalizedUnit ?? ''}
                        </td>
                        <td className="p-2 text-slate-300">{p.sourceFileName}</td>
                        <td className="p-2 text-slate-400">p.{p.sourcePage}</td>
                        <td className="p-2 text-slate-400">{p.extractionMethod}</td>
                        <td className="p-2 text-emerald-300">{Math.round(p.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* BOQ Items Audit */}
            {bundle.boqItems.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <h2 className="text-sm font-bold text-white">
                  BOQ Itemized Arithmetic & Volume Audit ({bundle.boqItems.length} Items)
                </h2>
                <div className="overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-[11px] uppercase text-slate-400">
                      <tr>
                        <th className="p-2">Code</th>
                        <th className="p-2">Description</th>
                        <th className="p-2">Qty</th>
                        <th className="p-2">Rate</th>
                        <th className="p-2">Reported Amt</th>
                        <th className="p-2">Expected Amt</th>
                        <th className="p-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {bundle.boqItems.map((b) => {
                        const errPct =
                          b.computedAmount > 0
                            ? (Math.abs(b.amount - b.computedAmount) / b.computedAmount) * 100
                            : 0;
                        const bad = errPct > bundle.project.tolerances.boqAmountPercent;
                        return (
                          <tr key={b.itemId} className={bad ? 'bg-rose-950/20' : ''}>
                            <td className="p-2 font-mono text-slate-300">{b.itemCode}</td>
                            <td className="p-2 text-white">{b.description}</td>
                            <td className="p-2">
                              {b.quantity.toLocaleString('en-IN')} {b.unit}
                            </td>
                            <td className="p-2">{b.rate.toLocaleString('en-IN')}</td>
                            <td className="p-2">{b.amount.toLocaleString('en-IN')}</td>
                            <td className="p-2">{b.computedAmount.toLocaleString('en-IN')}</td>
                            <td className="p-2">
                              {bad ? (
                                <span className="text-rose-400 font-semibold">
                                  Mismatch ({errPct.toFixed(1)}%)
                                </span>
                              ) : (
                                <span className="text-emerald-400">OK</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 5: RULES, TOLERANCES & LLM ADVISOR */}
        {activeTab === 'rules' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <h2 className="text-sm font-bold text-white">Add Custom Engineering Rule</h2>
                <div className="space-y-2 text-xs">
                  <input
                    type="text"
                    placeholder="Rule Name (e.g., Minimum Subgrade CBR >= 8%)"
                    value={customRuleName}
                    onChange={(e) => setCustomRuleName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={customParamKey}
                      onChange={(e) => setCustomParamKey(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                    />
                    <select
                      value={customOp}
                      onChange={(e) => setCustomOp(e.target.value as typeof customOp)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                    >
                      <option value="gte">&gt;=</option>
                      <option value="lte">&lt;=</option>
                      <option value="gt">&gt;</option>
                      <option value="lt">&lt;</option>
                      <option value="eq">==</option>
                    </select>
                    <input
                      type="number"
                      value={customThreshold}
                      onChange={(e) => setCustomThreshold(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                    />
                  </div>
                  <button
                    onClick={handleAddCustomRule}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add & Run Custom Rule
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5 text-xs">
                <h2 className="text-sm font-bold text-white">Optional Bounded LLM Advisor (Layer 2)</h2>
                <p className="text-slate-400">
                  Runs 100% offline & deterministic by default. Optionally enable Gemini to polish
                  NHAI reviewer observation phrasing (strictly locked against altering numbers or
                  inventing IRC clauses).
                </p>
                <label className="flex items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={llmEnabled}
                    onChange={(e) => setLlmEnabled(e.target.checked)}
                  />
                  Enable Gemini Observation Polish
                </label>
                {llmEnabled && (
                  <input
                    type="password"
                    placeholder="Optional Gemini API Key (never stored on disk)"
                    value={llmApiKey}
                    onChange={(e) => setLlmApiKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  />
                )}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <h2 className="text-sm font-bold text-white">
                Versioned Validation Rule Repository ({rules.length} Rules)
              </h2>
              <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
                {rules.map((r) => (
                  <div
                    key={r.ruleId}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-white">
                        <span className="mr-2 font-mono text-amber-300">{r.ruleId}</span>
                        {r.ruleName}
                      </div>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          SEVERITY_STYLES[r.severity] ?? ''
                        }`}
                      >
                        {r.severity}
                      </span>
                    </div>
                    <div className="mt-1 text-slate-400">{r.logic}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: QA BENCHMARK & AUDIT LOG */}
        {activeTab === 'qa' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-bold text-white">Golden Benchmark & Anti-Hallucination QA</h2>
              </div>
              {benchmark ? (
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="text-slate-400">Parameter Recall</div>
                    <div className="mt-1 text-2xl font-bold text-emerald-400">
                      {Math.round(benchmark.parameterRecall * 100)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="text-slate-400">Finding Recall</div>
                    <div className="mt-1 text-2xl font-bold text-emerald-400">
                      {Math.round(benchmark.findingRecall * 100)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="text-slate-400">Evidence-Link Accuracy</div>
                    <div className="mt-1 text-2xl font-bold text-amber-400">
                      {Math.round(benchmark.evidenceLinkAccuracy * 100)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="text-slate-400">End-to-End Latency</div>
                    <div className="mt-1 text-2xl font-bold text-sky-400">
                      {benchmark.endToEndLatencyMs} ms
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">Run `npm run eval` to populate Golden Benchmark metrics.</p>
              )}
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-200">
                <strong>Zero-Hallucination Guarantee:</strong> Every finding passes an explicit evidence gate
                requiring source document ID, page number, and extracted snippet or inventory proof.
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">Immutable Audit Trail</h2>
              </div>
              <div className="max-h-96 space-y-2 overflow-y-auto text-xs">
                {(bundle?.auditLogs ?? []).map((a) => (
                  <div
                    key={a.auditId}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="font-mono font-semibold text-amber-300">{a.eventType}</span>
                      <span>{new Date(a.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="mt-1 text-slate-200">{a.details}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      Actor: {a.actor} • Engine: {a.modelVersion} • Rules: v{a.ruleVersion}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* New Project Modal */}
      {showNewProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 space-y-4">
            <h3 className="text-base font-bold text-white">Create New NHAI DPR Review Project</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400">Project Name</label>
                <input
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400">NH Number</label>
                  <input
                    value={newProjNh}
                    onChange={(e) => setNewProjNh(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400">State</label>
                  <input
                    value={newProjState}
                    onChange={(e) => setNewProjState(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-400">Project Configuration</label>
                <select
                  value={newProjType}
                  onChange={(e) => setNewProjType(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                >
                  <option value="four_laning">Four-Laning (IRC:SP:84)</option>
                  <option value="six_laning">Six-Laning (IRC:SP:87)</option>
                  <option value="two_laning">Two-Laning with Paved Shoulder (IRC:SP:73)</option>
                  <option value="expressway">Expressway</option>
                  <option value="bridge">Major Bridge / ROB</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowNewProject(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateProject}
                className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950"
              >
                Create Project
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
