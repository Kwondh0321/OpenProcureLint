import { createHash } from 'node:crypto';
import type { AnalysisResult } from './analyzer.ts';

export type CorpusCategory = 'service' | 'goods' | 'construction' | 'foreign' | 'other' | 'seed';
export type CorpusFormat = 'PDF' | 'HWP' | 'HWPX';
export type QualityStatus = 'pass' | 'warn' | 'fail';

export interface CorpusOperationConfig {
  category: Exclude<CorpusCategory, 'seed'>;
  endpoint: string;
  label: string;
}

export interface CorpusConfig {
  schemaVersion: '1.0';
  targetDocuments: number;
  dateRange: { start: string; end: string };
  operations: CorpusOperationConfig[];
  titleKeywords: string[];
  allowedFormats: Array<'pdf' | 'hwp' | 'hwpx'>;
  pageSize: number;
  windowDays: number;
  requestDelayMs: number;
  maxApiCallsPerRun: number;
  downloadConcurrency: number;
  maxFileBytes: number;
  maxAttachmentsPerBid: number;
  maxDocumentsPerAgency: number;
  riskEnrichedRatio: number;
  reviewSampleSize: number;
}

export interface CorpusCandidate {
  candidateId: string;
  bidNoticeNo: string;
  bidNoticeOrder: string;
  bidKey: string;
  category: CorpusCategory;
  title: string;
  institution: string;
  noticeDate: string;
  noticeUrl: string;
  attachmentName: string;
  attachmentUrl: string;
  declaredFormat: CorpusFormat;
  matchedKeywords: string[];
  riskEnriched: boolean;
}

export interface CorpusRecord extends CorpusCandidate {
  schemaVersion: '1.0';
  documentId: string;
  localPath: string;
  detectedFormat: CorpusFormat;
  byteSize: number;
  sha256: string;
  fetchedAt: string;
  source: 'data.go.kr-g2b-api' | 'benchmark-seed';
  sourceApi?: string;
}

export interface CorpusAnalysisRecord {
  schemaVersion: '1.0';
  documentId: string;
  analyzedAt: string;
  engineVersion: string;
  rulePackVersion: string;
  status: 'analyzed' | 'failed';
  format?: CorpusFormat;
  pages?: number;
  extraction?: {
    method: string;
    nativeCharacters: number;
    ocrCharacters: number;
    sparsePages: number;
    extractionStrength: number;
  };
  needsOcr?: boolean;
  warnings?: string[];
  analysis?: AnalysisResult;
  error?: string;
}

export interface QualityCheck {
  id: string;
  label: string;
  status: QualityStatus;
  value: number | string;
  threshold: string;
  detail: string;
}

export interface CorpusQualityProfile {
  schemaVersion: '1.0';
  generatedAt: string;
  targetDocuments: number;
  overallStatus: QualityStatus;
  grain: 'one downloaded procurement attachment per row';
  primaryKey: 'documentId';
  counts: {
    documents: number;
    uniqueDocuments: number;
    uniqueBids: number;
    uniqueFiles: number;
    duplicateFiles: number;
    fileIntegrityErrors: number;
    invalidMetadata: number;
    inconsistentFormats: number;
    futureDatedDocuments: number;
    analysisSucceeded: number;
    analysisFailed: number;
    needsOcr: number;
  };
  rates: {
    metadataCompleteness: number;
    fileUniqueness: number;
    analysisSuccess: number;
  };
  distributions: {
    format: Record<string, number>;
    category: Record<string, number>;
    year: Record<string, number>;
    riskMode: Record<string, number>;
    agencyTop10: Array<{ institution: string; documents: number; share: number }>;
    score: { minimum: number | null; median: number | null; mean: number | null; maximum: number | null };
  };
  checks: QualityCheck[];
}

type ApiRow = Record<string, unknown>;

function textValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

export function stableHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function normalizeApiItems(value: unknown): ApiRow[] {
  if (!value || typeof value !== 'object') return [];
  const root = value as Record<string, unknown>;
  const response = root.response && typeof root.response === 'object' ? root.response as Record<string, unknown> : root;
  const body = response.body && typeof response.body === 'object' ? response.body as Record<string, unknown> : {};
  if (Array.isArray(body.items)) return body.items.filter((entry): entry is ApiRow => Boolean(entry) && typeof entry === 'object');
  const items = body.items && typeof body.items === 'object' ? body.items as Record<string, unknown> : {};
  const item = items.item;
  if (Array.isArray(item)) return item.filter((entry): entry is ApiRow => Boolean(entry) && typeof entry === 'object');
  if (item && typeof item === 'object') return [item as ApiRow];
  return [];
}

export function apiResult(value: unknown): { code: string; message: string; totalCount: number; numOfRows: number } {
  if (!value || typeof value !== 'object') return { code: '', message: 'Malformed response', totalCount: 0, numOfRows: 0 };
  const root = value as Record<string, unknown>;
  const response = root.response && typeof root.response === 'object' ? root.response as Record<string, unknown> : root;
  const header = response.header && typeof response.header === 'object' ? response.header as Record<string, unknown> : {};
  const body = response.body && typeof response.body === 'object' ? response.body as Record<string, unknown> : {};
  return {
    code: textValue(header.resultCode),
    message: textValue(header.resultMsg),
    totalCount: Number(textValue(body.totalCount)) || 0,
    numOfRows: Number(textValue(body.numOfRows)) || 0,
  };
}

function normalizeDate(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8) return '';
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

export function extensionFormat(fileName: string): CorpusFormat | null {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]+)(?:$|[?#])/);
  if (match?.[1] === 'pdf') return 'PDF';
  if (match?.[1] === 'hwp') return 'HWP';
  if (match?.[1] === 'hwpx') return 'HWPX';
  return null;
}

export function detectDocumentFormat(bytes: Uint8Array, fileName: string): CorpusFormat | null {
  const pdf = bytes.byteLength >= 5 && new TextDecoder('ascii').decode(bytes.subarray(0, 5)) === '%PDF-';
  if (pdf) return 'PDF';
  const oleMagic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (bytes.byteLength >= oleMagic.length && oleMagic.every((value, index) => bytes[index] === value)) return 'HWP';
  const zip = bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]);
  if (zip && extensionFormat(fileName) === 'HWPX') return 'HWPX';
  return null;
}

export function safeFileName(value: string, maxUtf8Bytes = 120): string {
  const normalized = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  const source = normalized || 'document';
  let output = '';
  for (const character of source) {
    const candidate = output + character;
    const filesystemRepresentation = process.platform === 'darwin' ? candidate.normalize('NFD') : candidate;
    if (Buffer.byteLength(filesystemRepresentation, 'utf8') > maxUtf8Bytes) break;
    output += character;
  }
  return output || 'document';
}

export function corpusFileName(candidate: Pick<CorpusCandidate, 'bidKey' | 'candidateId' | 'attachmentName'>, format: CorpusFormat): string {
  const leafName = candidate.attachmentName.split(/[\\/]/).at(-1) ?? candidate.attachmentName;
  const nameWithoutExtension = leafName.replace(/\.(?:pdf|hwp|hwpx)$/i, '');
  return `${safeFileName(candidate.bidKey, 48)}_${candidate.candidateId.slice(0, 8)}_${safeFileName(nameWithoutExtension, 96)}.${format.toLowerCase()}`;
}

export function extractCandidatesFromApiRow(row: ApiRow, category: CorpusCategory, keywords: string[]): CorpusCandidate[] {
  const bidNoticeNo = textValue(row.bidNtceNo);
  if (!bidNoticeNo) return [];
  const bidNoticeOrder = textValue(row.bidNtceOrd).padStart(3, '0') || '000';
  const title = textValue(row.bidNtceNm);
  const institution = textValue(row.dminsttNm) || textValue(row.ntceInsttNm);
  const noticeDate = normalizeDate(textValue(row.bidNtceDt) || textValue(row.rgstDt));
  const noticeUrl = textValue(row.bidNtceDtlUrl) || textValue(row.bidNtceUrl)
    || `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${encodeURIComponent(bidNoticeNo)}&bidPbancOrd=${encodeURIComponent(bidNoticeOrder)}`;
  const candidates: CorpusCandidate[] = [];
  for (let index = 1; index <= 10; index += 1) {
    const attachmentName = textValue(row[`ntceSpecFileNm${index}`]);
    const attachmentUrl = textValue(row[`ntceSpecDocUrl${index}`]);
    const declaredFormat = extensionFormat(attachmentName);
    if (!attachmentName || !attachmentUrl || !declaredFormat) continue;
    const searchable = `${title}\n${attachmentName}`.toLocaleLowerCase('ko-KR');
    const matchedKeywords = [...new Set(keywords.filter((keyword) => searchable.includes(keyword.toLocaleLowerCase('ko-KR'))))];
    const candidateId = stableHash(`${bidNoticeNo}|${bidNoticeOrder}|${attachmentUrl}`).slice(0, 24);
    candidates.push({
      candidateId,
      bidNoticeNo,
      bidNoticeOrder,
      bidKey: `${bidNoticeNo}-${bidNoticeOrder}`,
      category,
      title,
      institution,
      noticeDate,
      noticeUrl,
      attachmentName,
      attachmentUrl,
      declaredFormat,
      matchedKeywords,
      riskEnriched: matchedKeywords.length > 0,
    });
  }
  return candidates;
}

function candidateYear(candidate: CorpusCandidate): string {
  return /^\d{4}/.test(candidate.noticeDate) ? candidate.noticeDate.slice(0, 4) : 'unknown';
}

function newestBidRevisionOnly(candidates: CorpusCandidate[]): CorpusCandidate[] {
  const newestOrder = new Map<string, string>();
  for (const candidate of candidates) {
    const current = newestOrder.get(candidate.bidNoticeNo);
    if (current === undefined || candidate.bidNoticeOrder.localeCompare(current, undefined, { numeric: true }) > 0) {
      newestOrder.set(candidate.bidNoticeNo, candidate.bidNoticeOrder);
    }
  }
  return candidates.filter((candidate) => newestOrder.get(candidate.bidNoticeNo) === candidate.bidNoticeOrder);
}

function roundRobinSelect(
  candidates: CorpusCandidate[],
  target: number,
  options: { maxPerAgency: number; maxPerBid: number },
  selected: CorpusCandidate[],
  selectedIds: Set<string>,
  agencyCounts: Map<string, number>,
  bidCounts: Map<string, number>,
): void {
  const groups = new Map<string, CorpusCandidate[]>();
  for (const candidate of candidates) {
    const key = `${candidateYear(candidate)}|${candidate.category}`;
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.sort((a, b) => stableHash(a.candidateId).localeCompare(stableHash(b.candidateId)));
  const orderedGroups = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  let progress = true;
  while (selected.length < target && progress) {
    progress = false;
    for (const [, group] of orderedGroups) {
      while (group.length) {
        const candidate = group.shift()!;
        if (selectedIds.has(candidate.candidateId)) continue;
        if ((agencyCounts.get(candidate.institution) ?? 0) >= options.maxPerAgency) continue;
        if ((bidCounts.get(candidate.bidKey) ?? 0) >= options.maxPerBid) continue;
        selected.push(candidate);
        selectedIds.add(candidate.candidateId);
        agencyCounts.set(candidate.institution, (agencyCounts.get(candidate.institution) ?? 0) + 1);
        bidCounts.set(candidate.bidKey, (bidCounts.get(candidate.bidKey) ?? 0) + 1);
        progress = true;
        break;
      }
      if (selected.length >= target) break;
    }
  }
}

export function selectCorpusCandidates(
  input: CorpusCandidate[],
  options: { target: number; riskEnrichedRatio: number; maxPerAgency: number; maxPerBid: number },
): CorpusCandidate[] {
  const byId = new Map(input.map((candidate) => [candidate.candidateId, candidate]));
  const candidates = newestBidRevisionOnly([...byId.values()]);
  const selected: CorpusCandidate[] = [];
  const selectedIds = new Set<string>();
  const agencyCounts = new Map<string, number>();
  const bidCounts = new Map<string, number>();
  const riskTarget = Math.round(options.target * Math.max(0, Math.min(1, options.riskEnrichedRatio)));
  roundRobinSelect(candidates.filter((candidate) => candidate.riskEnriched), riskTarget, options, selected, selectedIds, agencyCounts, bidCounts);
  roundRobinSelect(candidates.filter((candidate) => !candidate.riskEnriched), options.target, options, selected, selectedIds, agencyCounts, bidCounts);
  roundRobinSelect(candidates.filter((candidate) => candidate.riskEnriched), options.target, options, selected, selectedIds, agencyCounts, bidCounts);
  if (selected.length < options.target) {
    roundRobinSelect(candidates, options.target, { ...options, maxPerAgency: Number.POSITIVE_INFINITY }, selected, selectedIds, agencyCounts, bidCounts);
  }
  return selected
    .sort((a, b) => stableHash(`selection-order|${a.candidateId}`).localeCompare(stableHash(`selection-order|${b.candidateId}`)))
    .slice(0, options.target);
}

function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  return Object.fromEntries([...items.reduce((map, item) => {
    const value = key(item) || 'unknown';
    map.set(value, (map.get(value) ?? 0) + 1);
    return map;
  }, new Map<string, number>())].sort(([a], [b]) => a.localeCompare(b)));
}

function round(value: number, digits = 4): number {
  return Number(value.toFixed(digits));
}

function quantile(sorted: number[], proportion: number): number | null {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * proportion;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return round(sorted[lower] + ((sorted[lower + 1] ?? sorted[lower]) - sorted[lower]) * fraction, 2);
}

export function buildCorpusQualityProfile(
  records: CorpusRecord[],
  analyses: CorpusAnalysisRecord[],
  targetDocuments: number,
  fileIntegrityErrors = 0,
): CorpusQualityProfile {
  const uniqueDocumentIds = new Set(records.map((record) => record.documentId));
  const uniqueBids = new Set(records.map((record) => record.bidKey));
  const uniqueFiles = new Set(records.map((record) => record.sha256));
  const requiredMetadata = records.flatMap((record) => [record.bidNoticeNo, record.title, record.institution, record.noticeDate, record.noticeUrl, record.attachmentUrl, record.sha256]);
  const metadataCompleteness = requiredMetadata.length ? requiredMetadata.filter(Boolean).length / requiredMetadata.length : 0;
  const fileUniqueness = records.length ? uniqueFiles.size / records.length : 0;
  const analysisByDocument = new Map(analyses.filter((analysis) => uniqueDocumentIds.has(analysis.documentId)).map((analysis) => [analysis.documentId, analysis]));
  const relevantAnalyses = [...analysisByDocument.values()];
  const analysisSucceeded = relevantAnalyses.filter((analysis) => analysis.status === 'analyzed').length;
  const analysisFailed = relevantAnalyses.filter((analysis) => analysis.status === 'failed').length;
  const analysisSuccess = records.length ? analysisSucceeded / records.length : 0;
  const needsOcr = relevantAnalyses.filter((analysis) => analysis.needsOcr).length;
  const nowDate = new Date().toISOString().slice(0, 10);
  const validUrl = (value: string) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  };
  const invalidMetadata = records.filter((record) => !/^\d{4}-\d{2}-\d{2}$/.test(record.noticeDate)
    || !/^[a-f0-9]{64}$/.test(record.sha256) || !validUrl(record.noticeUrl) || !validUrl(record.attachmentUrl)).length;
  const inconsistentFormats = records.filter((record) => record.declaredFormat !== record.detectedFormat
    || !record.localPath.toLowerCase().endsWith(`.${record.detectedFormat.toLowerCase()}`)).length;
  const futureDatedDocuments = records.filter((record) => record.noticeDate > nowDate).length;
  const scores = relevantAnalyses.flatMap((analysis) => analysis.analysis ? [analysis.analysis.score] : []).sort((a, b) => a - b);
  const agencyCounts = Object.entries(countBy(records, (record) => record.institution)).sort(([, a], [, b]) => b - a);
  const agencyTop10 = agencyCounts.slice(0, 10).map(([institution, documents]) => ({
    institution,
    documents,
    share: round(records.length ? documents / records.length : 0),
  }));
  const checks: QualityCheck[] = [
    {
      id: 'volume', label: '목표 문서 수', status: records.length >= targetDocuments ? 'pass' : 'fail', value: records.length,
      threshold: `>= ${targetDocuments}`, detail: `${targetDocuments}건 목표 대비 ${records.length}건을 확보했습니다.`,
    },
    {
      id: 'primary-key', label: '기본키 유일성', status: uniqueDocumentIds.size === records.length ? 'pass' : 'fail',
      value: round(records.length ? uniqueDocumentIds.size / records.length : 0), threshold: '= 1.0', detail: 'documentId 중복 여부입니다.',
    },
    {
      id: 'file-uniqueness', label: '원문 파일 유일성', status: fileUniqueness >= 0.98 ? 'pass' : fileUniqueness >= 0.95 ? 'warn' : 'fail',
      value: round(fileUniqueness), threshold: '>= 0.98', detail: 'SHA-256 기준 동일 파일의 중복 비율을 확인합니다.',
    },
    {
      id: 'metadata-completeness', label: '핵심 메타데이터 완전성', status: metadataCompleteness >= 0.98 ? 'pass' : metadataCompleteness >= 0.95 ? 'warn' : 'fail',
      value: round(metadataCompleteness), threshold: '>= 0.98', detail: '공고번호·제목·기관·일자·출처 URL·해시의 채움 비율입니다.',
    },
    {
      id: 'analysis-success', label: '문서 분석 성공률', status: analysisSuccess >= 0.95 ? 'pass' : analysisSuccess >= 0.9 ? 'warn' : 'fail',
      value: round(analysisSuccess), threshold: '>= 0.95', detail: 'PDF/HWP/HWPX 파싱과 규칙 분석을 완료한 비율입니다.',
    },
    {
      id: 'file-integrity', label: '로컬 원문 무결성', status: fileIntegrityErrors === 0 ? 'pass' : 'fail',
      value: fileIntegrityErrors, threshold: '= 0 errors', detail: '파일 존재·크기·SHA-256·매직바이트가 manifest와 일치하는지 확인합니다.',
    },
    {
      id: 'metadata-validity', label: '메타데이터 유효성', status: invalidMetadata === 0 ? 'pass' : invalidMetadata / Math.max(1, records.length) <= 0.01 ? 'warn' : 'fail',
      value: invalidMetadata, threshold: '= 0 invalid rows', detail: '날짜·HTTPS 출처 URL·SHA-256 형식의 유효성을 확인합니다.',
    },
    {
      id: 'format-consistency', label: '형식 일관성', status: inconsistentFormats === 0 ? 'pass' : 'fail',
      value: inconsistentFormats, threshold: '= 0 mismatches', detail: '선언 형식·매직바이트 판별 형식·로컬 확장자가 일치하는지 확인합니다.',
    },
    {
      id: 'date-timeliness', label: '공고일 시점 유효성', status: futureDatedDocuments === 0 ? 'pass' : 'fail',
      value: futureDatedDocuments, threshold: '= 0 future rows', detail: '실행일 이후로 잘못 기록된 공고가 없는지 확인합니다.',
    },
    {
      id: 'agency-concentration', label: '단일 기관 집중도', status: (agencyTop10[0]?.share ?? 0) <= 0.1 || records.length < 50 ? 'pass' : 'warn',
      value: agencyTop10[0]?.share ?? 0, threshold: records.length < 50 ? 'informational until n >= 50' : '<= 0.10', detail: '특정 기관 문서가 코퍼스를 지배하는지 확인합니다.',
    },
    {
      id: 'format-coverage', label: '문서 형식 범위', status: Object.keys(countBy(records, (record) => record.detectedFormat)).length >= 2 || records.length < 50 ? 'pass' : 'warn',
      value: Object.keys(countBy(records, (record) => record.detectedFormat)).length, threshold: records.length < 50 ? 'informational until n >= 50' : '>= 2 formats', detail: 'PDF뿐 아니라 HWP/HWPX가 포함되는지 확인합니다.',
    },
  ];
  const overallStatus: QualityStatus = checks.some((check) => check.status === 'fail') ? 'fail' : checks.some((check) => check.status === 'warn') ? 'warn' : 'pass';
  return {
    schemaVersion: '1.0', generatedAt: new Date().toISOString(), targetDocuments, overallStatus,
    grain: 'one downloaded procurement attachment per row', primaryKey: 'documentId',
    counts: {
      documents: records.length, uniqueDocuments: uniqueDocumentIds.size, uniqueBids: uniqueBids.size,
      uniqueFiles: uniqueFiles.size, duplicateFiles: records.length - uniqueFiles.size,
      fileIntegrityErrors, invalidMetadata, inconsistentFormats, futureDatedDocuments,
      analysisSucceeded, analysisFailed, needsOcr,
    },
    rates: { metadataCompleteness: round(metadataCompleteness), fileUniqueness: round(fileUniqueness), analysisSuccess: round(analysisSuccess) },
    distributions: {
      format: countBy(records, (record) => record.detectedFormat),
      category: countBy(records, (record) => record.category),
      year: countBy(records, (record) => candidateYear(record)),
      riskMode: countBy(records, (record) => record.riskEnriched ? 'risk-enriched' : 'general-control'),
      agencyTop10,
      score: {
        minimum: scores[0] ?? null,
        median: quantile(scores, 0.5),
        mean: scores.length ? round(scores.reduce((sum, score) => sum + score, 0) / scores.length, 2) : null,
        maximum: scores.at(-1) ?? null,
      },
    },
    checks,
  };
}

export function reviewStratum(record: CorpusRecord, analysis?: CorpusAnalysisRecord): string {
  const score = analysis?.analysis?.score;
  const band = score === undefined ? 'failed' : score < 30 ? 'low' : score < 60 ? 'medium' : 'high';
  return `${band}|${record.detectedFormat}|${candidateYear(record)}|${record.riskEnriched ? 'risk' : 'control'}`;
}

export function selectReviewSample(records: CorpusRecord[], analyses: CorpusAnalysisRecord[], size: number): Array<{ record: CorpusRecord; analysis?: CorpusAnalysisRecord }> {
  const analysisById = new Map(analyses.map((analysis) => [analysis.documentId, analysis]));
  const entries = records.map((record) => ({ record, analysis: analysisById.get(record.documentId) }));
  const groups = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = reviewStratum(entry.record, entry.analysis);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.sort((a, b) => stableHash(a.record.documentId).localeCompare(stableHash(b.record.documentId)));
  const sample: typeof entries = [];
  const ordered = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  let progress = true;
  while (sample.length < Math.min(size, entries.length) && progress) {
    progress = false;
    for (const [, group] of ordered) {
      const entry = group.shift();
      if (!entry) continue;
      sample.push(entry);
      progress = true;
      if (sample.length >= size) break;
    }
  }
  return sample;
}

export function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
