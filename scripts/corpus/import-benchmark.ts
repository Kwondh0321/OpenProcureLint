import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { extensionFormat, stableHash, type CorpusConfig, type CorpusRecord } from '../../lib/corpus.ts';
import { corpusRootFromArgs, projectRoot, readJson, readJsonLines, writeJsonLinesAtomic } from './common.ts';

interface BenchmarkDocument {
  title: string;
  institution: string;
  date: string;
  bidNumber: string;
  fileName: string;
  sha256: string;
  sourceUrl: string;
  noticeUrl: string;
}

interface BenchmarkPayload {
  documents: BenchmarkDocument[];
}

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const manifestPath = join(corpusRoot, 'manifests', 'documents.jsonl');
  const benchmark = await readJson<BenchmarkPayload>(join(projectRoot, 'data', 'benchmark-results.json'));
  const config = await readJson<CorpusConfig>(join(projectRoot, 'data', 'corpus-config.json'));
  const existing = await readJsonLines<CorpusRecord>(manifestPath);
  const records = [...existing];
  const existingCandidates = new Set(records.map((record) => record.candidateId));
  const existingHashes = new Set(records.map((record) => record.sha256));
  const sourceRoot = resolve(projectRoot, '..', 'source_docs');
  const outputRoot = join(corpusRoot, 'raw', 'seed');
  await mkdir(outputRoot, { recursive: true });

  for (const document of benchmark.documents) {
    const sourcePath = join(sourceRoot, basename(document.fileName));
    const bytes = new Uint8Array(await readFile(sourcePath));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== document.sha256) throw new Error(`${document.fileName}의 SHA-256이 벤치마크 메타데이터와 다릅니다.`);
    const candidateId = stableHash(`${document.bidNumber}|000|${document.sourceUrl}`).slice(0, 24);
    if (existingCandidates.has(candidateId) || existingHashes.has(sha256)) continue;
    const outputPath = join(outputRoot, basename(document.fileName));
    await copyFile(sourcePath, outputPath);
    const searchable = `${document.title}\n${document.fileName}`.toLocaleLowerCase('ko-KR');
    const matchedKeywords = config.titleKeywords.filter((keyword) => searchable.includes(keyword.toLocaleLowerCase('ko-KR')));
    const format = extensionFormat(document.fileName);
    if (!format) throw new Error(`${document.fileName} 형식을 판별하지 못했습니다.`);
    records.push({
      schemaVersion: '1.0',
      documentId: `${document.bidNumber}-000-${sha256.slice(0, 16)}`,
      candidateId,
      bidNoticeNo: document.bidNumber,
      bidNoticeOrder: '000',
      bidKey: `${document.bidNumber}-000`,
      category: 'seed',
      title: document.title,
      institution: document.institution,
      noticeDate: document.date,
      noticeUrl: document.noticeUrl,
      attachmentName: document.fileName,
      attachmentUrl: document.sourceUrl,
      declaredFormat: format,
      detectedFormat: format,
      matchedKeywords,
      riskEnriched: matchedKeywords.length > 0,
      localPath: relative(corpusRoot, outputPath),
      byteSize: bytes.byteLength,
      sha256,
      fetchedAt: new Date().toISOString(),
      source: 'benchmark-seed',
      sourceApi: 'https://www.g2b.go.kr/',
    });
    existingCandidates.add(candidateId);
    existingHashes.add(sha256);
  }
  await writeJsonLinesAtomic(manifestPath, records);
  console.log(`벤치마크 시드 가져오기 완료: 코퍼스 ${records.length}건 (이번 시드 최대 ${benchmark.documents.length}건)`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
