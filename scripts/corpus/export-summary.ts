import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCsv } from '../../lib/corpus-evaluation.ts';
import type { CorpusCandidate, CorpusConfig, CorpusQualityProfile } from '../../lib/corpus.ts';
import { corpusRootFromArgs, projectRoot, readJson, readJsonLines, writeJsonAtomic } from './common.ts';

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const config = await readJson<CorpusConfig>(join(projectRoot, 'data', 'corpus-config.json'));
  const profile = await readJson<CorpusQualityProfile>(join(corpusRoot, 'processed', 'quality-profile.json'));
  const candidates = await readJsonLines<CorpusCandidate>(join(corpusRoot, 'state', 'candidates.jsonl'));
  const labels = parseCsv(await readFile(join(corpusRoot, 'review', 'labels.csv'), 'utf8'));
  const noticeDates = candidates.map((candidate) => candidate.noticeDate).filter(Boolean).sort();
  const development = labels.filter((row) => row.evaluation_split === 'development').length;
  const test = labels.filter((row) => row.evaluation_split === 'test').length;
  const labelsComplete = labels.length > 0 && labels.every((row) => ['yes', 'no'].includes(row.adjudicated_lockin.trim().toLowerCase()));
  const riskCandidates = candidates.filter((candidate) => candidate.riskEnriched).length;
  const payload = {
    schemaVersion: '1.0',
    generatedAt: profile.generatedAt,
    source: {
      name: '나라장터 입찰공고정보서비스',
      url: 'https://www.data.go.kr/data/15129394/openapi.do',
      period: `${noticeDates[0] ?? config.dateRange.start}/${noticeDates.at(-1) ?? config.dateRange.end}`,
    },
    candidateInventory: {
      attachments: candidates.length,
      riskEnriched: riskCandidates,
      generalControl: candidates.length - riskCandidates,
    },
    corpus: {
      documents: profile.counts.documents,
      uniqueDocuments: profile.counts.uniqueDocuments,
      uniqueBids: profile.counts.uniqueBids,
      analysisSucceeded: profile.counts.analysisSucceeded,
      analysisFailed: profile.counts.analysisFailed,
      needsOcr: profile.counts.needsOcr,
      analysisSuccessRate: profile.rates.analysisSuccess,
      fileIntegrityErrors: profile.counts.fileIntegrityErrors,
      metadataCompleteness: profile.rates.metadataCompleteness,
      riskEnriched: profile.distributions.riskMode['risk-enriched'] ?? 0,
      generalControl: profile.distributions.riskMode['general-control'] ?? 0,
      formats: profile.distributions.format,
      years: profile.distributions.year,
    },
    review: {
      blindSample: labels.length,
      development,
      test,
      status: labelsComplete ? 'human-labels-complete' : 'awaiting-human-labels',
    },
    qualityStatus: profile.overallStatus,
  };
  await writeJsonAtomic(join(projectRoot, 'data', 'corpus-summary.json'), payload);
  console.log(`공개 코퍼스 요약 갱신: 문서 ${profile.counts.documents}건 · 분석 성공 ${profile.counts.analysisSucceeded}건 · OCR 대기 ${profile.counts.needsOcr}건`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
