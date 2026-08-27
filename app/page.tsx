'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  LoaderCircle,
  LockKeyhole,
  RefreshCcw,
  Scale,
  SearchCheck,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import benchmarkData from '@/data/benchmark-results.json';
import corpusSummaryData from '@/data/corpus-summary.json';
import evaluationData from '@/data/evaluation-results.json';
import { analyzeText, type AnalysisResult, type Finding, type RiskLevel } from '@/lib/analyzer';
import { extractDocument, type ParsedDocument } from '@/lib/parsers';

interface BenchmarkDocument {
  id: string;
  title: string;
  institution: string;
  date: string;
  bidNumber: string;
  pages: number;
  fileName: string;
  sourceUrl: string;
  noticeUrl: string;
  sha256: string;
  format: 'PDF';
  analysis: AnalysisResult;
}

interface UploadResult {
  fileName: string;
  fileSize: number;
  parsed: ParsedDocument;
  analysis: AnalysisResult;
}

const benchmark = benchmarkData as unknown as {
  generatedAt: string;
  engineVersion: string;
  source: string;
  documents: BenchmarkDocument[];
};

const evaluation = evaluationData as {
  dataset: { cases: number; nature: string };
  metrics: { precision: number; recall: number; f1: number; scoreGuardPassRate: number };
  caveat: string;
};

const corpusSummary = corpusSummaryData as {
  candidateInventory: { attachments: number };
  corpus: {
    documents: number;
    analysisSucceeded: number;
    analysisFailed: number;
    needsOcr: number;
    analysisSuccessRate: number;
    fileIntegrityErrors: number;
  };
  review: { blindSample: number; development: number; test: number; status: string };
};

const levelClass: Record<RiskLevel, string> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

const categoryDescriptions: Record<string, string> = {
  'named-product': '제품·버전 고정',
  'ecosystem-coupling': '기존 환경 결합',
  'supplier-gate': '공급자 자격 제한',
  'license-coupling': '라이선스 구조',
  'proprietary-format': '제출 포맷 제한',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('ko-KR').format(value);
}

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character] ?? character));
}

function ScoreDial({ analysis, compact = false }: { analysis: AnalysisResult; compact?: boolean }) {
  const style = { '--score': `${analysis.score * 3.6}deg` } as React.CSSProperties;
  return (
    <div className={`score-dial ${levelClass[analysis.level]} ${compact ? 'compact' : ''}`} style={style}>
      <div className="score-dial-inner">
        <strong>{analysis.score}</strong>
        <span>/100</span>
      </div>
    </div>
  );
}

function RiskBadge({ analysis }: { analysis: AnalysisResult }) {
  return <span className={`risk-badge ${levelClass[analysis.level]}`}>{analysis.levelLabel}</span>;
}

function CategoryBars({ analysis }: { analysis: AnalysisResult }) {
  const rows = useMemo(() => {
    const max = Math.max(1, ...analysis.categoryScores.map((category) => category.cap));
    return analysis.categoryScores
      .map((category) => ({ category: category.category, value: category.capped, raw: category.raw, cap: category.cap, width: Math.max(8, Math.round((category.capped / max) * 100)) }))
      .sort((a, b) => b.value - a.value);
  }, [analysis]);

  return (
    <div className="category-bars" aria-label="위험 범주별 기여도">
      {rows.length ? rows.map((row) => (
        <div className="category-row" key={row.category}>
          <div className="category-label">
            <span>{categoryDescriptions[row.category] ?? row.category}</span>
            <strong>+{row.value}{row.raw > row.cap ? ` · 상한 ${row.cap}` : ''}</strong>
          </div>
          <div className="bar-track"><span style={{ width: `${row.width}%` }} /></div>
        </div>
      )) : <p className="empty-breakdown">직접적인 위험 신호가 없습니다.</p>}
    </div>
  );
}

function Findings({ findings, limit, format = 'PDF' }: { findings: Finding[]; limit?: number; format?: ParsedDocument['format'] }) {
  const visible = typeof limit === 'number' ? findings.slice(0, limit) : findings;
  return (
    <div className="findings-list">
      {visible.map((finding) => (
        <article className={`finding-card ${finding.impact < 0 ? 'mitigation' : ''}`} key={finding.id}>
          <div className="finding-head">
            <span className="finding-category">{finding.categoryLabel} · {finding.contextLabel}</span>
            <span className={`impact ${finding.impact < 0 ? 'negative' : ''}`}>
              {finding.impact > 0 ? '+' : ''}{finding.impact}점
            </span>
          </div>
          <h4>{finding.title}</h4>
          <blockquote>
            {finding.page ? <span className="page-tag">{format === 'PDF' ? `p.${finding.page}` : `구간 ${finding.page}`}</span> : null}
            “{finding.snippet}”
          </blockquote>
          <p>{finding.explanation}</p>
          <small className="evidence-strength">근거 강도 {finding.evidenceStrength}/100 · 통계적 정확도가 아님</small>
          {finding.alternatives.length ? (
            <div className="alternatives">
              <span>검토할 대안</span>
              <div>{finding.alternatives.map((alternative) => <em key={alternative}>{alternative}</em>)}</div>
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [stage, setStage] = useState<'idle' | 'reading' | 'result' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [selectedSampleId, setSelectedSampleId] = useState('kornu-vmware');
  const [showAllFindings, setShowAllFindings] = useState(false);

  const selectedSample = benchmark.documents.find((document) => document.id === selectedSampleId) ?? benchmark.documents[0];
  const totalPages = benchmark.documents.reduce((total, document) => total + document.pages, 0);
  const analysisSuccessPercent = (corpusSummary.corpus.analysisSuccessRate * 100).toFixed(1);

  async function handleFile(file: File) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError('');
    setUploadResult(null);
    setStage('reading');
    setProgress(2);
    setProgressMessage('파일 형식을 확인하는 중');
    setShowAllFindings(false);
    try {
      const parsed = await extractDocument(file, {
        signal: controller.signal,
        enableOcr: true,
        onProgress: (nextProgress, message) => {
          setProgress(nextProgress);
          setProgressMessage(message);
        },
      });
      if (controller.signal.aborted) return;
      setProgress(93);
      setProgressMessage('종속성 신호를 교차 검사하는 중');
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const analysis = analyzeText(parsed.text);
      setProgress(100);
      setProgressMessage('검사 완료');
      setUploadResult({ fileName: file.name, fileSize: file.size, parsed, analysis });
      setStage('result');
      window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'AbortError') {
        setStage('idle');
        setProgress(0);
        return;
      }
      setError(reason instanceof Error ? reason.message : '문서를 분석하지 못했습니다.');
      setStage('error');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function resetUpload() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStage('idle');
    setUploadResult(null);
    setError('');
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
  }

  function exportResult() {
    if (!uploadResult) return;
    const payload = {
      tool: 'OpenProcureLint',
      engineVersion: benchmark.engineVersion,
      analyzedAt: new Date().toISOString(),
      document: {
        fileName: uploadResult.fileName,
        fileSize: uploadResult.fileSize,
        format: uploadResult.parsed.format,
        pages: uploadResult.parsed.pages,
        warnings: uploadResult.parsed.warnings,
        extraction: uploadResult.parsed.extraction,
      },
      analysis: uploadResult.analysis,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${uploadResult.fileName.replace(/\.[^.]+$/, '')}-openprocurelint.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportHtmlReport() {
    if (!uploadResult) return;
    const { analysis, parsed, fileName } = uploadResult;
    const findings = analysis.findings.map((finding) => `
      <article>
        <div class="meta"><span>${escapeHtml(finding.categoryLabel)} · ${escapeHtml(finding.contextLabel)}</span><strong>${finding.impact > 0 ? '+' : ''}${finding.impact}점</strong></div>
        <h2>${escapeHtml(finding.title)}</h2>
        <blockquote>${escapeHtml(finding.snippet)}</blockquote>
        <p>${escapeHtml(finding.explanation)}</p>
        ${finding.alternatives.length ? `<p class="alternatives"><b>검토할 대안:</b> ${finding.alternatives.map(escapeHtml).join(' · ')}</p>` : ''}
      </article>`).join('');
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(fileName)} - OpenProcureLint</title><style>body{max-width:920px;margin:0 auto;padding:48px 24px;font:15px/1.65 Arial,sans-serif;color:#17211d}header{padding-bottom:26px;border-bottom:2px solid #17211d}.score{font:700 56px Georgia;color:#087a4d}.meta{display:flex;justify-content:space-between;gap:16px;color:#66736d;font-size:12px}.meta strong{color:#9d3d2f}article{margin-top:18px;padding:22px;border:1px solid #dce3dd;border-radius:12px}h1{font-size:28px}h2{font-size:18px}blockquote{margin:12px 0;padding:13px;border-left:3px solid #087a4d;background:#f3f6f1}.alternatives{color:#087a4d}.notice{margin-top:24px;padding:14px;background:#fff8dd;font-size:12px}@media print{body{padding:0}article{break-inside:avoid}}</style></head><body><header><p>OpenProcureLint · Engine ${escapeHtml(analysis.engineVersion)}</p><h1>${escapeHtml(fileName)}</h1><div class="score">${analysis.score}/100</div><p><b>${escapeHtml(analysis.levelLabel)}</b> · 추출 신뢰도 ${parsed.extraction.extractionStrength}/100 · 근거 강도 ${analysis.evidenceStrength || '탐지 없음'}</p><p>${escapeHtml(analysis.summary)}</p></header>${findings || '<p>직접적인 위험 신호가 탐지되지 않았습니다.</p>'}<div class="notice">이 결과는 법률 판단이 아니라 검토 우선순위입니다. 업무 필요성, 기존 자산, 보안 인증과 전환 비용을 담당자가 함께 확인해야 합니다.</div></body></html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${fileName.replace(/\.[^.]+$/, '')}-openprocurelint-report.html`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="OpenProcureLint 홈">
          <span className="brand-mark">O</span>
          <span>OpenProcureLint</span>
        </a>
        <nav aria-label="주요 메뉴">
          <a href="#project">프로젝트 소개</a>
          <a href="#samples">실문서 검증</a>
          <a href="#method">판정 기준</a>
          <a className="open-source-nav" href="#open-source"><FileCheck2 size={15} /> 공개 자료</a>
          <span className="version-badge">v{benchmark.engineVersion}</span>
        </nav>
      </header>

      <section className="hero" id="top">
        <div className="hero-layout">
          <div className="hero-intro">
            <div className="eyebrow"><span /> 오픈소스 개발자대회 출품작</div>
            <h1>조달 문서의<br /><em>벤더 종속성</em>을 근거와 함께 확인합니다.</h1>
            <p className="hero-copy">
              PDF·HWP·HWPX 원문에서 특정 제품 지정, 제조사·총판 자격 요구, 전용 규격과 폐쇄형 포맷 조건을 찾아 검토할 문장과 대안을 보여줍니다.
            </p>
            <div className="development-note">
              <strong>개방을 막는 요구사항을, 공개된 규칙으로 점검합니다.</strong>
              <span>2023–2026년 첨부 후보 {formatCount(corpusSummary.candidateInventory.attachments)}건 탐색 · 고유 원문 {formatCount(corpusSummary.corpus.documents)}건 수집·검증</span>
            </div>
            <div className="trust-row" aria-label="지원 기능">
              <span><Check size={14} /> 브라우저 로컬 분석</span>
              <span><Check size={14} /> 스캔 PDF OCR</span>
              <span><Check size={14} /> HWP 표·글상자</span>
            </div>
          </div>
          <div className="hero-tool">
            <div className="tool-heading"><strong>문서 분석</strong><span><LockKeyhole size={13} /> 원문 미전송</span></div>
            <label
              className={`upload-card ${isDragging ? 'dragging' : ''} ${stage === 'reading' ? 'reading' : ''}`}
              aria-label="조달 문서 업로드"
              onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={(event) => { event.preventDefault(); setIsDragging(false); }}
              onDrop={(event) => {
                event.preventDefault();
                setIsDragging(false);
                const file = event.dataTransfer.files[0];
                if (file && stage !== 'reading') void handleFile(file);
              }}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".pdf,.hwp,.hwpx,application/pdf,application/x-hwp,application/hwp+zip"
                disabled={stage === 'reading'}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void handleFile(file);
                }}
              />
              {stage === 'reading' ? (
                <>
                  <span className="upload-icon loading"><LoaderCircle size={24} /></span>
                  <span className="upload-title">{progressMessage}</span>
                  <span className="upload-sub">브라우저 안에서만 처리하고 있습니다</span>
                  <span className="progress-track"><span style={{ width: `${progress}%` }} /></span>
                  <span className="progress-number">{progress}%</span>
                  <button
                    type="button"
                    className="cancel-analysis"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      resetUpload();
                    }}
                  ><X size={13} /> 분석 취소</button>
                </>
              ) : (
                <>
                  <span className="upload-icon"><UploadCloud size={23} /></span>
                  <span className="upload-title">분석할 문서를 선택하세요</span>
                  <span className="upload-sub">PDF · HWP 5.x · HWPX / 최대 30MB</span>
                  <span className="upload-button">파일 선택</span>
                  <span className="privacy">파일은 브라우저 메모리에서만 처리됩니다</span>
                </>
              )}
            </label>
            {stage === 'error' ? (
              <div className="upload-error" role="alert">
                <AlertCircle size={18} />
                <span>{error}</span>
                <button type="button" onClick={resetUpload}>다시 선택</button>
              </div>
            ) : null}
          </div>
        </div>
        <a className="scroll-hint" href="#samples">개발 코퍼스 보기 <ArrowDown size={14} /></a>
      </section>

      {uploadResult ? (
        <section className="result-section" ref={resultRef} aria-live="polite">
          <div className="section-heading result-heading">
            <div>
              <span className="section-kicker dark">분석 결과</span>
              <h2>업로드 문서 검사 결과</h2>
              <p>{uploadResult.fileName} · {uploadResult.parsed.format} · {formatBytes(uploadResult.fileSize)}{uploadResult.parsed.pages ? ` · ${uploadResult.parsed.pages}쪽` : ''}</p>
            </div>
            <div className="result-actions">
              <button type="button" className="secondary-button" onClick={resetUpload}><RefreshCcw size={15} /> 다른 문서</button>
              <button type="button" className="secondary-button" onClick={exportHtmlReport}><FileText size={15} /> HTML 보고서</button>
              <button type="button" className="primary-button" onClick={exportResult}><Download size={15} /> JSON 저장</button>
            </div>
          </div>

          <div className="result-grid">
            <article className="score-panel">
              <RiskBadge analysis={uploadResult.analysis} />
              <ScoreDial analysis={uploadResult.analysis} />
              <h3>벤더 종속성 점수</h3>
              <p>{uploadResult.analysis.summary}</p>
              <div className="confidence"><SearchCheck size={15} /> 근거 강도 {uploadResult.analysis.evidenceStrength || '탐지 없음'}{uploadResult.analysis.evidenceStrength ? '/100' : ''} · 정확도 아님</div>
            </article>
            <article className="breakdown-panel">
              <div className="panel-title">
                <div><span>신호별 기여도</span><strong>{uploadResult.analysis.findingCount}건 탐지</strong></div>
                <small>완화 신호 {uploadResult.analysis.mitigationCount}건 반영</small>
              </div>
              <CategoryBars analysis={uploadResult.analysis} />
            </article>
          </div>

          <div className="extraction-diagnostics" aria-label="문서 추출 진단">
            <div><span>추출 방식</span><strong>{uploadResult.parsed.extraction.method === 'hybrid' ? '원문 + OCR' : uploadResult.parsed.extraction.method === 'ocr' ? 'OCR' : '원문 구조'}</strong></div>
            <div><span>추출 신뢰도</span><strong>{uploadResult.parsed.extraction.extractionStrength}/100</strong></div>
            <div><span>OCR</span><strong>{uploadResult.parsed.extraction.ocrPages ? `${uploadResult.parsed.extraction.ocrPages}쪽` : uploadResult.parsed.extraction.embeddedImagesAnalyzed ? `이미지 ${uploadResult.parsed.extraction.embeddedImagesAnalyzed}개` : '불필요'}</strong></div>
            <div><span>구조 요소</span><strong>{uploadResult.parsed.extraction.structuredControls ? `${uploadResult.parsed.extraction.structuredControls}개` : '해당 없음'}</strong></div>
          </div>

          {uploadResult.parsed.warnings.length ? (
            <div className="warning-note"><AlertCircle size={16} /> {uploadResult.parsed.warnings.join(' ')}</div>
          ) : null}

          <div className="findings-heading">
            <div><span className="section-kicker dark">판정 근거</span><h3>근거 문장과 대안</h3></div>
            <span>단순 키워드 수가 아니라 문맥별 1개 신호로 묶었습니다.</span>
          </div>
          <Findings findings={uploadResult.analysis.findings} format={uploadResult.parsed.format} limit={showAllFindings ? undefined : 4} />
          {uploadResult.analysis.findings.length > 4 ? (
            <button type="button" className="show-more" onClick={() => setShowAllFindings((current) => !current)}>
              {showAllFindings ? '접기' : `나머지 ${uploadResult.analysis.findings.length - 4}건 보기`} <ChevronRight size={15} />
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="project-section" id="project">
        <div className="project-intro">
          <div>
            <span className="section-kicker dark">출품작 소개</span>
            <h2>개방을 막는 조건을<br />개방된 방식으로 찾습니다.</h2>
          </div>
          <p>공공기관의 제안요청서에는 특정 제품, 제조사 확약, 전용 규격처럼 경쟁과 전환을 어렵게 만드는 조건이 숨어 있을 수 있습니다. OpenProcureLint는 그 문장을 찾아 사람이 다시 검토할 수 있도록 근거와 대안을 함께 제시합니다.</p>
        </div>
        <div className="project-principles">
          <article><span>문제</span><h3>수백 쪽 문서 속 종속 조건</h3><p>단순 검색으로는 필수 요구와 기존 자산 목록, 예시, 동등제품 허용 문맥을 구분하기 어렵습니다.</p></article>
          <article><span>접근</span><h3>파일은 로컬에서, 판정은 근거와 함께</h3><p>PDF·HWP·HWPX를 브라우저에서 직접 읽고 점수보다 먼저 원문 인용과 적용 이유를 보여줍니다.</p></article>
          <article><span>오픈소스</span><h3>규칙부터 평가 방법까지 공개</h3><p>JSON 규칙 팩, 파서, CLI, 테스트와 검수 절차를 공개해 조달·정책·개발자가 함께 고칠 수 있습니다.</p></article>
        </div>
        <div className="project-statement">
          <strong>왜 오픈소스인가</strong>
          <p>특정 공급자에게 종속되지 않는 조달을 돕는 도구 자체도 특정 사업자에게 종속되어서는 안 됩니다. 탐지 기준을 코드 밖에 공개하고, 누구나 검토·수정·재사용할 수 있게 만든 이유입니다.</p>
        </div>
      </section>

      <section className="benchmark-section" id="samples">
        <div className="section-heading">
          <div>
            <span className="section-kicker">실문서 검증</span>
            <h2>대규모 실제 조달 문서를<br />바탕으로 만들었습니다.</h2>
          </div>
          <p>2023–2026년 나라장터 첨부 후보 {formatCount(corpusSummary.candidateInventory.attachments)}건을 탐색하고, 연도·업무·기관·형식을 나눠 {formatCount(corpusSummary.corpus.documents)}건의 원문 코퍼스를 구축했습니다. 아래에는 공고번호와 원문을 즉시 확인할 수 있는 대표 사례 10건·총 {formatCount(totalPages)}쪽을 공개합니다.</p>
        </div>

        <div className="benchmark-stats">
          <div><span>후보 인벤토리</span><strong>{formatCount(corpusSummary.candidateInventory.attachments)}</strong><small>나라장터 첨부파일</small></div>
          <div><span>고유 원문 코퍼스</span><strong>{formatCount(corpusSummary.corpus.documents)}</strong><small>중복·무결성 검사 완료</small></div>
          <div><span>자동 분석 완료</span><strong>{formatCount(corpusSummary.corpus.analysisSucceeded)}</strong><small>{analysisSuccessPercent}% · 처리 성공률</small></div>
          <div><span>블라인드 검수 표본</span><strong>{formatCount(corpusSummary.review.blindSample)}</strong><small>{corpusSummary.review.development} 개발 · {corpusSummary.review.test} 테스트</small></div>
        </div>

        <p className="corpus-quality-note"><ShieldCheck size={15} /> 파일 해시·형식·메타데이터 품질 검사 전 항목 통과 · 대량 분석 실패 {corpusSummary.corpus.analysisFailed}건 · 긴 스캔·짧은 본문 추가 확인 {corpusSummary.corpus.needsOcr}건</p>

        <div className="benchmark-layout">
          <div className="document-list" role="list" aria-label="분석한 공개 조달 문서">
            {benchmark.documents.map((document, index) => (
              <button
                type="button"
                role="listitem"
                className={`document-row ${selectedSampleId === document.id ? 'selected' : ''}`}
                key={document.id}
                onClick={() => setSelectedSampleId(document.id)}
              >
                <span className="document-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="document-copy">
                  <small>{document.institution} · {document.date}</small>
                  <strong>{document.title}</strong>
                  <em>{document.pages}쪽 · {document.bidNumber}</em>
                </span>
                <span className={`mini-score ${levelClass[document.analysis.level]}`}>{document.analysis.score}</span>
                <ChevronRight size={17} />
              </button>
            ))}
          </div>

          <aside className="sample-detail">
            <div className="sample-detail-top">
              <div><RiskBadge analysis={selectedSample.analysis} /><h3>{selectedSample.title}</h3><p>{selectedSample.institution} · {selectedSample.bidNumber}</p></div>
              <ScoreDial analysis={selectedSample.analysis} compact />
            </div>
            <p className="sample-summary">{selectedSample.analysis.summary}</p>
            <p className="sample-hash">원문 SHA-256 · {selectedSample.sha256}</p>
            <CategoryBars analysis={selectedSample.analysis} />
            <div className="sample-evidence">
              <span>주요 검토 항목</span>
              {selectedSample.analysis.findings.filter((finding) => finding.impact > 0).slice(0, 3).map((finding) => (
                <div key={finding.id}><strong>+{finding.impact}</strong><p>{finding.title}</p></div>
              ))}
            </div>
            <div className="sample-links">
              <a href={selectedSample.noticeUrl} target="_blank" rel="noreferrer">나라장터 공고 <ExternalLink size={14} /></a>
              <a href={selectedSample.sourceUrl} target="_blank" rel="noreferrer">원문 PDF <Download size={14} /></a>
            </div>
          </aside>
        </div>
      </section>

      <section className="method-section" id="method">
        <div className="method-intro">
          <span className="section-kicker dark">판정 기준</span>
          <h2>판정 결과를 사람이<br />검토할 수 있게 설계했습니다.</h2>
          <p>점수는 위법 여부가 아니라 검토 순서를 정하기 위한 지표입니다. 판정에는 외부·내부 LLM을 쓰지 않고 스캔 문자 복원에만 로컬 OCR을 사용합니다. 업무 필요성, 기존 자산, 보안 인증과 전환 비용은 담당자가 근거 문장과 함께 판단합니다.</p>
        </div>
        <div className="method-cards">
          <article><FileText size={22} /><span>01</span><h3>원문 + OCR 추출</h3><p>PDF 텍스트가 부족한 페이지만 한국어·영어 OCR하고, HWP/HWPX의 표·글상자 문단과 큰 첨부 이미지를 함께 읽습니다.</p></article>
          <article><SearchCheck size={22} /><span>02</span><h3>문맥 구분</h3><p>제품 필수 조건과 유지보수 목록·예시·복수 지원 목록·동등제품 허용을 서로 다른 가중치로 분류합니다.</p></article>
          <article><Scale size={22} /><span>03</span><h3>상한과 완화</h3><p>반복 제품명으로 점수가 포화되지 않도록 범주별 상한을 두고, 개방형 표준과 이관 계획은 차감합니다.</p></article>
          <article><ShieldCheck size={22} /><span>04</span><h3>재현 가능한 근거</h3><p>공개 JSON 규칙 팩, 원문 인용, 점수 공식, 합성 회귀셋과 실문서 블라인드 검수표를 함께 관리합니다.</p></article>
        </div>
        <div className="evaluation-panel">
          <div className="evaluation-copy">
            <span className="section-kicker dark">회귀 검증 결과</span>
            <h3>규칙 변경 전후의 결과를 지속적으로 확인합니다.</h3>
            <p>{evaluation.dataset.cases}개 {evaluation.dataset.nature}에서 규칙 회귀를 자동 검사했습니다. 별도로 실제 문서 400건의 블라인드 검수표를 준비했으며, 인간 라벨 합의 전에는 일반화 정확도로 주장하지 않습니다.</p>
          </div>
          <div className="evaluation-metrics">
            <div><span>탐지 정밀도</span><strong>{evaluation.metrics.precision}%</strong></div>
            <div><span>탐지 재현율</span><strong>{evaluation.metrics.recall}%</strong></div>
            <div><span>F1 지표</span><strong>{evaluation.metrics.f1}%</strong></div>
            <div><span>점수 경계 통과</span><strong>{evaluation.metrics.scoreGuardPassRate}%</strong></div>
          </div>
          <p className="evaluation-caveat"><AlertCircle size={15} /> {evaluation.caveat}</p>
        </div>
        <div className="limitations">
          <AlertCircle size={18} />
          <div><strong>남아 있는 경계 조건도 숨기지 않습니다.</strong><p>사용자 업로드에서는 텍스트가 부족한 PDF 최대 40쪽에 자동 OCR을 적용합니다. 암호화·배포용 HWP는 편집 가능한 사본이 필요하고, 복잡한 HWP 개체의 화면 읽기 순서는 다를 수 있습니다. 점수는 법률 판정이 아니라 검토 우선순위입니다.</p></div>
        </div>
      </section>

      <section className="open-source-section" id="open-source">
        <div className="open-source-icon"><FileCheck2 size={32} /></div>
        <div><span>Apache-2.0 · 규칙 팩 · 평가 자료</span><h2>검사 결과뿐 아니라<br />검사하는 방법도 공개합니다.</h2></div>
        <div className="open-source-actions">
          <a href="/openprocurelint-source-v0.2.0.zip" download>소스코드 받기 <Download size={16} /></a>
          <a href="/rules-ko.json" download>규칙 팩 <ArrowRight size={16} /></a>
          <a href="/corpus-summary.json" download>코퍼스 품질 요약 <ArrowRight size={16} /></a>
        </div>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top"><span className="brand-mark">O</span><span>OpenProcureLint</span></a>
        <p>공공 조달 문서의 벤더 종속성을 근거 문장과 함께 점검합니다. 결과는 법률 판단이 아닙니다.</p>
        <span>오픈소스 개발자대회 출품작 · Engine v{benchmark.engineVersion}</span>
      </footer>
    </main>
  );
}
