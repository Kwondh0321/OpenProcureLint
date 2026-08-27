import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { analyzeText, ENGINE_VERSION, RULE_PACK_VERSION } from '../../lib/analyzer.ts';
import { extractDocument, type DocumentFile } from '../../lib/parsers.ts';
import type { CorpusAnalysisRecord, CorpusRecord } from '../../lib/corpus.ts';
import { argumentValue, asPositiveInteger, corpusRootFromArgs, fileArrayBuffer, hasArgument, readJsonLines, writeJsonLinesAtomic } from './common.ts';

async function analyzeRecord(record: CorpusRecord, corpusRoot: string): Promise<CorpusAnalysisRecord> {
  const analyzedAt = new Date().toISOString();
  try {
    const bytes = new Uint8Array(await readFile(resolve(corpusRoot, record.localPath)));
    const file: DocumentFile = {
      name: record.attachmentName,
      size: bytes.byteLength,
      arrayBuffer: async () => fileArrayBuffer(bytes),
    };
    const parsed = await extractDocument(file, { enableOcr: false });
    const sparseRatio = parsed.pages ? parsed.extraction.sparsePages / parsed.pages : 0;
    const needsOcr = parsed.extraction.nativeCharacters < 200 || sparseRatio > 0.2;
    return {
      schemaVersion: '1.0', documentId: record.documentId, analyzedAt, engineVersion: ENGINE_VERSION,
      rulePackVersion: RULE_PACK_VERSION, status: 'analyzed', format: parsed.format, pages: parsed.pages,
      extraction: {
        method: parsed.extraction.method,
        nativeCharacters: parsed.extraction.nativeCharacters,
        ocrCharacters: parsed.extraction.ocrCharacters,
        sparsePages: parsed.extraction.sparsePages,
        extractionStrength: parsed.extraction.extractionStrength,
      },
      needsOcr,
      warnings: needsOcr ? [...parsed.warnings, '대규모 Node 분석에서는 OCR을 생략했습니다. 웹 업로드 분석 또는 별도 OCR 워커로 재처리해야 합니다.'] : parsed.warnings,
      analysis: analyzeText(parsed.text),
    };
  } catch (error) {
    return {
      schemaVersion: '1.0', documentId: record.documentId, analyzedAt, engineVersion: ENGINE_VERSION,
      rulePackVersion: RULE_PACK_VERSION, status: 'failed', needsOcr: /OCR|텍스트|스캔/i.test(error instanceof Error ? error.message : String(error)),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const manifestPath = join(corpusRoot, 'manifests', 'documents.jsonl');
  const outputPath = join(corpusRoot, 'processed', 'analysis.jsonl');
  const records = await readJsonLines<CorpusRecord>(manifestPath);
  if (!records.length) throw new Error('분석할 코퍼스가 없습니다. 먼저 corpus:seed 또는 corpus:collect를 실행해 주세요.');
  const previous = hasArgument('refresh') ? [] : await readJsonLines<CorpusAnalysisRecord>(outputPath);
  const byId = new Map(previous
    .filter((analysis) => !hasArgument('retry-failed') || analysis.status === 'analyzed')
    .map((analysis) => [analysis.documentId, analysis]));
  const pending = records.filter((record) => !byId.has(record.documentId));
  const concurrency = Math.max(1, Math.min(8, asPositiveInteger(argumentValue('concurrency'), 2)));
  console.log(`일괄 분석 시작: 전체 ${records.length}건 · 완료 ${byId.size}건 · 대기 ${pending.length}건 · 동시 ${concurrency}건`);
  for (let index = 0; index < pending.length; index += concurrency) {
    const batch = pending.slice(index, index + concurrency);
    const results = await Promise.all(batch.map((record) => analyzeRecord(record, corpusRoot)));
    results.forEach((analysis) => byId.set(analysis.documentId, analysis));
    await writeJsonLinesAtomic(outputPath, records.flatMap((record) => {
      const analysis = byId.get(record.documentId);
      return analysis ? [analysis] : [];
    }));
    const finished = Math.min(index + batch.length, pending.length);
    if (finished % 10 < concurrency || finished === pending.length) console.log(`분석 ${finished}/${pending.length}건 완료`);
  }
  const analyses = [...byId.values()];
  console.log(`분석 종료: 성공 ${analyses.filter((analysis) => analysis.status === 'analyzed').length}건 · 실패 ${analyses.filter((analysis) => analysis.status === 'failed').length}건 · OCR 재처리 ${analyses.filter((analysis) => analysis.needsOcr).length}건`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
