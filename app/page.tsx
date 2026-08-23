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
} from 'lucide-react';
import benchmarkData from '@/data/benchmark-results.json';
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
  'proprietary-format': '폐쇄형 문서 포맷',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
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

function CategoryBars({ findings }: { findings: Finding[] }) {
  const rows = useMemo(() => {
    const totals = new Map<string, number>();
    findings.filter((finding) => finding.impact > 0).forEach((finding) => {
      totals.set(finding.category, (totals.get(finding.category) ?? 0) + finding.impact);
    });
    const max = Math.max(1, ...totals.values());
    return Array.from(totals.entries())
      .map(([category, value]) => ({ category, value, width: Math.max(8, Math.round((value / max) * 100)) }))
      .sort((a, b) => b.value - a.value);
  }, [findings]);

  return (
    <div className="category-bars" aria-label="위험 범주별 기여도">
      {rows.map((row) => (
        <div className="category-row" key={row.category}>
          <div className="category-label">
            <span>{categoryDescriptions[row.category] ?? row.category}</span>
            <strong>+{row.value}</strong>
          </div>
          <div className="bar-track"><span style={{ width: `${row.width}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

function Findings({ findings, limit }: { findings: Finding[]; limit?: number }) {
  const visible = typeof limit === 'number' ? findings.slice(0, limit) : findings;
  return (
    <div className="findings-list">
      {visible.map((finding) => (
        <article className={`finding-card ${finding.impact < 0 ? 'mitigation' : ''}`} key={finding.id}>
          <div className="finding-head">
            <span className="finding-category">{finding.categoryLabel}</span>
            <span className={`impact ${finding.impact < 0 ? 'negative' : ''}`}>
              {finding.impact > 0 ? '+' : ''}{finding.impact}점
            </span>
          </div>
          <h4>{finding.title}</h4>
          <blockquote>
            {finding.page ? <span className="page-tag">p.{finding.page}</span> : null}
            “{finding.snippet}”
          </blockquote>
          <p>{finding.explanation}</p>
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
  const [stage, setStage] = useState<'idle' | 'reading' | 'result' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [selectedSampleId, setSelectedSampleId] = useState('kornu-vmware');
  const [showAllFindings, setShowAllFindings] = useState(false);

  const selectedSample = benchmark.documents.find((document) => document.id === selectedSampleId) ?? benchmark.documents[0];
  const averageScore = Math.round(benchmark.documents.reduce((total, document) => total + document.analysis.score, 0) / benchmark.documents.length);
  const highRiskCount = benchmark.documents.filter((document) => document.analysis.score >= 65).length;
  const totalPages = benchmark.documents.reduce((total, document) => total + document.pages, 0);

  async function handleFile(file: File) {
    setError('');
    setUploadResult(null);
    setStage('reading');
    setProgress(2);
    setProgressMessage('파일 형식을 확인하는 중');
    setShowAllFindings(false);
    try {
      const parsed = await extractDocument(file, (nextProgress, message) => {
        setProgress(nextProgress);
        setProgressMessage(message);
      });
      setProgress(88);
      setProgressMessage('종속성 신호를 교차 검사하는 중');
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const analysis = analyzeText(parsed.text);
      setProgress(100);
      setProgressMessage('검사 완료');
      setUploadResult({ fileName: file.name, fileSize: file.size, parsed, analysis });
      setStage('result');
      window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '문서를 분석하지 못했습니다.');
      setStage('error');
    }
  }

  function resetUpload() {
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

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="OpenProcureLint 홈">
          <span className="brand-mark">O</span>
          <span>OpenProcureLint</span>
        </a>
        <nav aria-label="주요 메뉴">
          <a href="#samples">공개 문서 10건</a>
          <a href="#method">판정 기준</a>
          <span className="open-source-nav"><FileCheck2 size={15} /> 오픈소스</span>
          <span className="version-badge">v{benchmark.engineVersion}</span>
        </nav>
      </header>

      <section className="hero" id="top">
        <div className="eyebrow"><span /> PUBLIC PROCUREMENT AUDIT</div>
        <h1>조달 문서 속<br /><em>보이지 않는 종속성</em>을 찾습니다.</h1>
        <p className="hero-copy">
          PDF, HWP, HWPX 원문을 브라우저에서 직접 읽고 특정 제품·독점 포맷·제조사 확약 요구를 근거 문장과 함께 표시합니다.
        </p>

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
            </>
          ) : (
            <>
              <span className="upload-icon"><UploadCloud size={23} /></span>
              <span className="upload-title">검사할 조달 문서를 놓으세요</span>
              <span className="upload-sub">PDF · HWP 5.x · HWPX / 최대 30MB</span>
              <span className="upload-button">파일 선택</span>
              <span className="privacy"><LockKeyhole size={11} /> 원문은 서버로 전송하지 않습니다</span>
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

        <div className="trust-row" aria-label="지원 기능">
          <span><Check size={14} /> 로컬 분석</span>
          <span><Check size={14} /> 근거 문장 표시</span>
          <span><Check size={14} /> 오픈소스 대안 제안</span>
        </div>
        <a className="scroll-hint" href="#samples">실제 결과 보기 <ArrowDown size={14} /></a>
      </section>

      {uploadResult ? (
        <section className="result-section" ref={resultRef} aria-live="polite">
          <div className="section-heading result-heading">
            <div>
              <span className="section-kicker dark">YOUR DOCUMENT</span>
              <h2>업로드 문서 검사 결과</h2>
              <p>{uploadResult.fileName} · {uploadResult.parsed.format} · {formatBytes(uploadResult.fileSize)}{uploadResult.parsed.pages ? ` · ${uploadResult.parsed.pages}쪽` : ''}</p>
            </div>
            <div className="result-actions">
              <button type="button" className="secondary-button" onClick={resetUpload}><RefreshCcw size={15} /> 다른 문서</button>
              <button type="button" className="primary-button" onClick={exportResult}><Download size={15} /> JSON 저장</button>
            </div>
          </div>

          <div className="result-grid">
            <article className="score-panel">
              <RiskBadge analysis={uploadResult.analysis} />
              <ScoreDial analysis={uploadResult.analysis} />
              <h3>Vendor Lock-in Score</h3>
              <p>{uploadResult.analysis.summary}</p>
              <div className="confidence"><SearchCheck size={15} /> 규칙 근거 신뢰도 {uploadResult.analysis.confidence}%</div>
            </article>
            <article className="breakdown-panel">
              <div className="panel-title">
                <div><span>신호별 기여도</span><strong>{uploadResult.analysis.findingCount}건 탐지</strong></div>
                <small>완화 신호 {uploadResult.analysis.mitigationCount}건 반영</small>
              </div>
              <CategoryBars findings={uploadResult.analysis.findings} />
            </article>
          </div>

          {uploadResult.parsed.warnings.length ? (
            <div className="warning-note"><AlertCircle size={16} /> {uploadResult.parsed.warnings.join(' ')}</div>
          ) : null}

          <div className="findings-heading">
            <div><span className="section-kicker dark">EVIDENCE</span><h3>근거 문장과 대안</h3></div>
            <span>단순 키워드 수가 아니라 문맥별 1개 신호로 묶었습니다.</span>
          </div>
          <Findings findings={uploadResult.analysis.findings} limit={showAllFindings ? undefined : 4} />
          {uploadResult.analysis.findings.length > 4 ? (
            <button type="button" className="show-more" onClick={() => setShowAllFindings((current) => !current)}>
              {showAllFindings ? '접기' : `나머지 ${uploadResult.analysis.findings.length - 4}건 보기`} <ChevronRight size={15} />
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="benchmark-section" id="samples">
        <div className="section-heading">
          <div>
            <span className="section-kicker">BENCHMARK · G2B</span>
            <h2>공개 조달 문서 10건을<br />실제 엔진으로 검사했습니다.</h2>
          </div>
          <p>2025–2026년 나라장터 공개 첨부문서를 직접 내려받아 원문 전체를 분석했습니다. 문서를 고르면 근거와 대안을 볼 수 있습니다.</p>
        </div>

        <div className="benchmark-stats">
          <div><span>분석 문서</span><strong>10</strong><small>개 기관·사업</small></div>
          <div><span>전체 분량</span><strong>{totalPages}</strong><small>페이지</small></div>
          <div><span>평균 점수</span><strong>{averageScore}</strong><small>/ 100</small></div>
          <div><span>높은 위험</span><strong>{highRiskCount}</strong><small>건 · 65점 이상</small></div>
        </div>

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
            <CategoryBars findings={selectedSample.analysis.findings} />
            <div className="sample-evidence">
              <span>가장 큰 신호</span>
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
          <span className="section-kicker dark">HOW IT SCORES</span>
          <h2>높다고 모두 위법은 아니고,<br />낮다고 모두 안전한 것도 아닙니다.</h2>
          <p>점수는 검토 우선순위를 정하는 리스크 신호입니다. 최종 판단에는 업무 필요성, 기존 자산, 보안 인증, 전환 비용을 함께 확인해야 합니다.</p>
        </div>
        <div className="method-cards">
          <article><FileText size={22} /><span>01</span><h3>원문 추출</h3><p>PDF 텍스트 레이어, HWP 5.x 본문 스트림, HWPX XML에서 문단을 읽습니다.</p></article>
          <article><SearchCheck size={22} /><span>02</span><h3>문맥 탐지</h3><p>제품명, 호환 강제, 제조사 확약, 라이선스 단위, 제출 포맷을 문맥별로 묶습니다.</p></article>
          <article><Scale size={22} /><span>03</span><h3>완화 신호 반영</h3><p>동등제품 허용, 복수 플랫폼 지원, 개방형 표준 문구는 위험 점수에서 차감합니다.</p></article>
          <article><ShieldCheck size={22} /><span>04</span><h3>근거 공개</h3><p>모든 점수는 원문 인용, 영향 설명, 검토 가능한 개방형 대안과 연결됩니다.</p></article>
        </div>
        <div className="limitations">
          <AlertCircle size={18} />
          <div><strong>현재의 오차 범위</strong><p>스캔 이미지 PDF는 OCR이 필요하고, HWP의 글상자·도형 텍스트는 일부 누락될 수 있습니다. 제품명이 단순 현황 목록인지 필수 요구인지도 담당자 검토가 필요합니다.</p></div>
        </div>
      </section>

      <section className="open-source-section">
        <div className="open-source-icon"><FileCheck2 size={32} /></div>
        <div><span>OPEN SOURCE FOR OPEN PROCUREMENT</span><h2>개방을 가로막는 구조를,<br />개방된 도구로 드러냅니다.</h2></div>
        <a href="#top">내 문서 검사하기 <ArrowRight size={17} /></a>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top"><span className="brand-mark">O</span><span>OpenProcureLint</span></a>
        <p>브라우저 로컬 분석 · 원문 미전송 · 휴리스틱 결과는 법률 판단이 아닙니다.</p>
        <span>Engine v{benchmark.engineVersion}</span>
      </footer>
    </main>
  );
}
