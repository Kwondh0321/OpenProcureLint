import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { buildCorpusQualityProfile, detectDocumentFormat, type CorpusAnalysisRecord, type CorpusConfig, type CorpusRecord } from '../../lib/corpus.ts';
import { argumentValue, asPositiveInteger, corpusRootFromArgs, projectRoot, readJson, readJsonLines, writeJsonAtomic } from './common.ts';

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const config = await readJson<CorpusConfig>(join(projectRoot, 'data', 'corpus-config.json'));
  const target = asPositiveInteger(argumentValue('target'), config.targetDocuments);
  const records = await readJsonLines<CorpusRecord>(join(corpusRoot, 'manifests', 'documents.jsonl'));
  const analyses = await readJsonLines<CorpusAnalysisRecord>(join(corpusRoot, 'processed', 'analysis.jsonl'));
  let fileIntegrityErrors = 0;
  const rootPrefix = resolve(corpusRoot) + sep;
  for (const record of records) {
    try {
      const absolutePath = resolve(corpusRoot, record.localPath);
      if (!absolutePath.startsWith(rootPrefix)) throw new Error('path escapes corpus root');
      const bytes = new Uint8Array(await readFile(absolutePath));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const format = detectDocumentFormat(bytes, record.attachmentName);
      if (bytes.byteLength !== record.byteSize || sha256 !== record.sha256 || format !== record.detectedFormat) fileIntegrityErrors += 1;
    } catch {
      fileIntegrityErrors += 1;
    }
  }
  const profile = buildCorpusQualityProfile(records, analyses, target, fileIntegrityErrors);
  await writeJsonAtomic(join(corpusRoot, 'processed', 'quality-profile.json'), profile);
  console.log(`품질 상태: ${profile.overallStatus.toUpperCase()} · 문서 ${profile.counts.documents} · 고유 파일 ${profile.counts.uniqueFiles} · 분석 성공 ${(profile.rates.analysisSuccess * 100).toFixed(1)}%`);
  for (const check of profile.checks) console.log(`${check.status.toUpperCase().padEnd(4)} ${check.label}: ${check.value} (${check.threshold})`);
  if (profile.overallStatus === 'fail') process.exitCode = 2;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
