import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  csvCell,
  reviewStratum,
  selectReviewSample,
  stableHash,
  type CorpusAnalysisRecord,
  type CorpusConfig,
  type CorpusRecord,
} from '../../lib/corpus.ts';
import { argumentValue, asPositiveInteger, corpusRootFromArgs, hasArgument, projectRoot, readJson, readJsonLines } from './common.ts';

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const config = await readJson<CorpusConfig>(join(projectRoot, 'data', 'corpus-config.json'));
  const size = asPositiveInteger(argumentValue('size'), config.reviewSampleSize);
  const records = await readJsonLines<CorpusRecord>(join(corpusRoot, 'manifests', 'documents.jsonl'));
  const analyses = await readJsonLines<CorpusAnalysisRecord>(join(corpusRoot, 'processed', 'analysis.jsonl'));
  if (!records.length || !analyses.length) throw new Error('manifest와 analysis가 모두 필요합니다. corpus:analyze를 먼저 실행해 주세요.');
  const sample = selectReviewSample(records, analyses, size);
  const analysisById = new Map(analyses.map((analysis) => [analysis.documentId, analysis]));
  const populationCounts = new Map<string, number>();
  for (const record of records) {
    const stratum = reviewStratum(record, analysisById.get(record.documentId));
    populationCounts.set(stratum, (populationCounts.get(stratum) ?? 0) + 1);
  }
  const splitByDocument = new Map<string, 'development' | 'test'>();
  const byStratum = new Map<string, typeof sample>();
  for (const entry of sample) {
    const stratum = reviewStratum(entry.record, entry.analysis);
    const group = byStratum.get(stratum) ?? [];
    group.push(entry);
    byStratum.set(stratum, group);
  }
  for (const [groupIndex, [, group]] of [...byStratum.entries()].sort(([a], [b]) => a.localeCompare(b)).entries()) {
    group.sort((a, b) => a.record.documentId.localeCompare(b.record.documentId));
    group.forEach((entry, index) => splitByDocument.set(entry.record.documentId, (index + groupIndex) % 2 ? 'test' : 'development'));
  }
  const desiredTestSize = Math.floor(sample.length / 2);
  const currentTestSize = [...splitByDocument.values()].filter((split) => split === 'test').length;
  if (currentTestSize !== desiredTestSize) {
    const sourceSplit = currentTestSize > desiredTestSize ? 'test' : 'development';
    const destinationSplit = sourceSplit === 'test' ? 'development' : 'test';
    const moveCount = Math.abs(currentTestSize - desiredTestSize);
    sample
      .filter((entry) => splitByDocument.get(entry.record.documentId) === sourceSplit)
      .sort((a, b) => stableHash(a.record.documentId).localeCompare(stableHash(b.record.documentId)))
      .slice(0, moveCount)
      .forEach((entry) => splitByDocument.set(entry.record.documentId, destinationSplit));
  }
  const splitCounts = new Map<string, number>();
  for (const entry of sample) {
    const stratum = reviewStratum(entry.record, entry.analysis);
    const split = splitByDocument.get(entry.record.documentId)!;
    const key = `${stratum}|${split}`;
    splitCounts.set(key, (splitCounts.get(key) ?? 0) + 1);
  }
  const headers = [
    'document_id', 'bid_notice_no', 'title', 'institution', 'notice_date', 'notice_url', 'attachment_url', 'format',
    'sampling_stratum_id', 'evaluation_split', 'sampling_weight', 'labeling_guide_version',
    'reviewer_a_lockin', 'reviewer_a_rule_ids', 'reviewer_a_notes',
    'reviewer_b_lockin', 'reviewer_b_rule_ids', 'reviewer_b_notes',
    'adjudicated_lockin', 'adjudicated_rule_ids', 'adjudicated_notes',
  ];
  const labeledLines: Array<{ split: 'development' | 'test'; line: string }> = [];
  for (const { record, analysis } of sample) {
    const stratum = reviewStratum(record, analysis);
    const split = splitByDocument.get(record.documentId)!;
    const weight = (populationCounts.get(stratum) ?? 1) / (splitCounts.get(`${stratum}|${split}`) ?? 1);
    const values = [
      record.documentId, record.bidNoticeNo, record.title, record.institution, record.noticeDate, record.noticeUrl, record.attachmentUrl,
      record.detectedFormat, stableHash(stratum).slice(0, 12), split, weight.toFixed(6), '1.0',
      '', '', '', '', '', '', '', '', '',
    ];
    labeledLines.push({ split, line: values.map(csvCell).join(',') });
  }
  const outputPath = join(corpusRoot, 'review', 'labels.csv');
  const outputPaths = [outputPath, join(corpusRoot, 'review', 'labels-development.csv'), join(corpusRoot, 'review', 'labels-test.csv')];
  const existing = (await Promise.all(outputPaths.map((path) => access(path).then(() => path).catch(() => null)))).filter(Boolean);
  if (existing.length && !hasArgument('force')) {
    throw new Error(`기존 라벨 파일을 보호하기 위해 중단했습니다: ${existing.join(', ')}. 입력 내용이 없는 것을 확인한 경우에만 --force를 사용하세요.`);
  }
  await mkdir(dirname(outputPath), { recursive: true });
  const header = headers.join(',');
  await writeFile(outputPath, `${[header, ...labeledLines.map((entry) => entry.line)].join('\n')}\n`, 'utf8');
  await writeFile(outputPaths[1], `${[header, ...labeledLines.filter((entry) => entry.split === 'development').map((entry) => entry.line)].join('\n')}\n`, 'utf8');
  await writeFile(outputPaths[2], `${[header, ...labeledLines.filter((entry) => entry.split === 'test').map((entry) => entry.line)].join('\n')}\n`, 'utf8');
  console.log(`검수 표본 ${sample.length}건을 생성했습니다: ${outputPath}`);
  console.log('development와 test CSV를 분리했습니다. 두 검수자가 독립 입력한 뒤 합의(adjudicated_*) 열을 채우세요. rule_ids는 세미콜론으로 구분합니다.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
