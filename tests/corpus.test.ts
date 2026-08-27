import { describe, expect, it } from 'vitest';
import corpusSummary from '@/data/corpus-summary.json';
import {
  buildCorpusQualityProfile,
  apiResult,
  detectDocumentFormat,
  extractCandidatesFromApiRow,
  normalizeApiItems,
  selectCorpusCandidates,
  selectReviewSample,
  type CorpusAnalysisRecord,
  type CorpusCandidate,
  type CorpusRecord,
} from '@/lib/corpus';

function candidate(overrides: Partial<CorpusCandidate> = {}): CorpusCandidate {
  return {
    candidateId: overrides.candidateId ?? `candidate-${Math.random()}`,
    bidNoticeNo: overrides.bidNoticeNo ?? 'R25BK00000001',
    bidNoticeOrder: overrides.bidNoticeOrder ?? '000',
    bidKey: overrides.bidKey ?? `${overrides.bidNoticeNo ?? 'R25BK00000001'}-${overrides.bidNoticeOrder ?? '000'}`,
    category: overrides.category ?? 'service',
    title: overrides.title ?? '정보시스템 구축',
    institution: overrides.institution ?? '테스트기관',
    noticeDate: overrides.noticeDate ?? '2025-01-02',
    noticeUrl: overrides.noticeUrl ?? 'https://www.g2b.go.kr/notice',
    attachmentName: overrides.attachmentName ?? '제안요청서.pdf',
    attachmentUrl: overrides.attachmentUrl ?? 'https://www.g2b.go.kr/file.pdf',
    declaredFormat: overrides.declaredFormat ?? 'PDF',
    matchedKeywords: overrides.matchedKeywords ?? ['정보시스템'],
    riskEnriched: overrides.riskEnriched ?? true,
  };
}

function record(overrides: Partial<CorpusRecord> = {}): CorpusRecord {
  const base = candidate(overrides);
  return {
    ...base,
    schemaVersion: '1.0',
    documentId: overrides.documentId ?? `${base.bidKey}-abcd`,
    localPath: overrides.localPath ?? 'raw/file.pdf',
    detectedFormat: overrides.detectedFormat ?? 'PDF',
    byteSize: overrides.byteSize ?? 100,
    sha256: overrides.sha256 ?? 'a'.repeat(64),
    fetchedAt: overrides.fetchedAt ?? '2026-08-25T00:00:00.000Z',
    source: overrides.source ?? 'data.go.kr-g2b-api',
  };
}

function analysis(documentId: string, score = 40): CorpusAnalysisRecord {
  return {
    schemaVersion: '1.0', documentId, analyzedAt: '2026-08-25T00:00:00.000Z', engineVersion: 'test', rulePackVersion: 'test',
    status: 'analyzed', format: 'PDF', needsOcr: false,
    extraction: { method: 'native', nativeCharacters: 1000, ocrCharacters: 0, sparsePages: 0, extractionStrength: 95 },
    analysis: {
      score, level: 'medium', levelLabel: '주의 필요', evidenceStrength: 90, textLength: 1000, findingCount: 0,
      positiveSignals: 0, mitigationCount: 0, findings: [], categoryScores: [], topTerms: [], summary: '', methodology: '',
      engineVersion: 'test', rulePackVersion: 'test',
    },
  };
}

describe('large procurement corpus helpers', () => {
  it('keeps the published corpus summary internally consistent', () => {
    const corpus = corpusSummary.corpus;
    expect(corpus.analysisSucceeded + corpus.analysisFailed).toBe(corpus.documents);
    expect(corpus.riskEnriched + corpus.generalControl).toBe(corpus.documents);
    expect(Object.values(corpus.formats).reduce((total, count) => total + count, 0)).toBe(corpus.documents);
    expect(Object.values(corpus.years).reduce((total, count) => total + count, 0)).toBe(corpus.documents);
    expect(corpus.fileIntegrityErrors).toBe(0);
    expect(corpusSummary.review.development + corpusSummary.review.test).toBe(corpusSummary.review.blindSample);
  });

  it('normalizes both one-item and array API response envelopes', () => {
    expect(normalizeApiItems({ response: { body: { items: [{ bidNtceNo: 'direct-one' }, { bidNtceNo: 'direct-two' }] } } })).toHaveLength(2);
    expect(normalizeApiItems({ response: { body: { items: { item: { bidNtceNo: 'one' } } } } })).toHaveLength(1);
    expect(normalizeApiItems({ response: { body: { items: { item: [{ bidNtceNo: 'one' }, { bidNtceNo: 'two' }] } } } })).toHaveLength(2);
    expect(apiResult({ response: { header: { resultCode: '00' }, body: { totalCount: '2500', numOfRows: '100' } } })).toMatchObject({ code: '00', totalCount: 2500, numOfRows: 100 });
  });

  it('extracts only supported attachments and removes contact PII from the record shape', () => {
    const items = extractCandidatesFromApiRow({
      bidNtceNo: 'R25BK123', bidNtceOrd: '1', bidNtceNm: '클라우드 플랫폼 구축', dminsttNm: '공공기관', bidNtceDt: '202508251200',
      ntceInsttOfclEmailAdrs: 'not-collected@example.invalid', ntceSpecFileNm1: '제안요청서.HWP', ntceSpecDocUrl1: 'https://www.g2b.go.kr/a',
      ntceSpecFileNm2: 'image.png', ntceSpecDocUrl2: 'https://www.g2b.go.kr/b',
    }, 'service', ['클라우드']);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ bidNoticeOrder: '001', declaredFormat: 'HWP', riskEnriched: true });
    expect(items[0]).not.toHaveProperty('ntceInsttOfclEmailAdrs');
  });

  it('selects only the newest bid revision and keeps a general-document control group', () => {
    const input = [
      candidate({ candidateId: 'old', bidNoticeNo: 'A', bidNoticeOrder: '000', bidKey: 'A-000' }),
      candidate({ candidateId: 'new', bidNoticeNo: 'A', bidNoticeOrder: '001', bidKey: 'A-001' }),
      candidate({ candidateId: 'risk-2', bidNoticeNo: 'B', bidKey: 'B-000' }),
      candidate({ candidateId: 'control-1', bidNoticeNo: 'C', bidKey: 'C-000', riskEnriched: false, matchedKeywords: [] }),
      candidate({ candidateId: 'control-2', bidNoticeNo: 'D', bidKey: 'D-000', riskEnriched: false, matchedKeywords: [] }),
    ];
    const selected = selectCorpusCandidates(input, { target: 4, riskEnrichedRatio: 0.5, maxPerAgency: 10, maxPerBid: 1 });
    expect(selected.map((item) => item.candidateId)).not.toContain('old');
    expect(selected.filter((item) => !item.riskEnriched)).toHaveLength(2);
  });

  it('detects PDF, HWP and HWPX using magic bytes instead of trusting extensions', () => {
    expect(detectDocumentFormat(new TextEncoder().encode('%PDF-1.7'), 'wrong.hwp')).toBe('PDF');
    expect(detectDocumentFormat(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'file.pdf')).toBe('HWP');
    expect(detectDocumentFormat(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]), 'file.hwpx')).toBe('HWPX');
    expect(detectDocumentFormat(new TextEncoder().encode('not a document'), 'file.pdf')).toBeNull();
  });

  it('profiles duplicates, completeness, analysis success and review strata', () => {
    const records = [
      record({ documentId: 'doc-1', bidKey: 'bid-1', sha256: 'a'.repeat(64) }),
      record({ documentId: 'doc-2', bidKey: 'bid-2', sha256: 'b'.repeat(64), detectedFormat: 'HWP', declaredFormat: 'HWP', localPath: 'raw/file.hwp', riskEnriched: false }),
    ];
    const analyses = [analysis('doc-1', 20), analysis('doc-2', 70), analysis('orphan-document', 99)];
    const profile = buildCorpusQualityProfile(records, analyses, 2);
    expect(profile.overallStatus).toBe('pass');
    expect(profile.counts).toMatchObject({ documents: 2, uniqueFiles: 2, analysisSucceeded: 2 });
    expect(profile.distributions.score).toMatchObject({ minimum: 20, median: 45, maximum: 70 });
    expect(selectReviewSample(records, analyses, 2)).toHaveLength(2);
  });
});
