#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { analyzeText, ENGINE_VERSION } from '../lib/analyzer.ts';
import { extractDocument } from '../lib/parsers.ts';

function usage(): string {
  return `OpenProcureLint ${ENGINE_VERSION}

사용법:
  pnpm cli -- <문서.pdf|문서.hwp|문서.hwpx> [--json] [--fail-on 60]

옵션:
  --json           기계판독 가능한 JSON 출력
  --fail-on <점수> 해당 점수 이상이면 종료 코드 2 반환
  --help           도움말 출력

CLI는 텍스트 레이어가 있는 PDF와 HWP/HWPX를 로컬에서 분석합니다.
스캔 PDF OCR은 웹 인터페이스에서 사용할 수 있습니다.`;
}

const args = process.argv.slice(2);
if (!args.length || args.includes('--help')) {
  console.log(usage());
  process.exit(0);
}

const jsonOutput = args.includes('--json');
const failIndex = args.indexOf('--fail-on');
const failOn = failIndex >= 0 ? Number(args[failIndex + 1]) : undefined;
if (typeof failOn === 'number' && (!Number.isFinite(failOn) || failOn < 0 || failOn > 100)) {
  console.error('--fail-on 값은 0에서 100 사이여야 합니다.');
  process.exit(1);
}
const fileArgument = args.find((argument, index) => !argument.startsWith('--') && !(failIndex >= 0 && index === failIndex + 1));
if (!fileArgument) {
  console.error('분석할 문서 경로가 필요합니다.');
  process.exit(1);
}

const filePath = resolve(fileArgument);
if (!existsSync(filePath)) {
  console.error(`파일을 찾을 수 없습니다: ${fileArgument}`);
  process.exit(1);
}

try {
  const bytes = Uint8Array.from(readFileSync(filePath));
  const file = {
    name: basename(filePath),
    size: bytes.byteLength,
    async arrayBuffer(): Promise<ArrayBuffer> {
      return Uint8Array.from(bytes).buffer;
    },
  };
  const parsed = await extractDocument(file, {
    enableOcr: false,
    onProgress: jsonOutput ? undefined : (_progress, message) => process.stderr.write(`\r${message.padEnd(56)}`),
  });
  if (!jsonOutput) process.stderr.write('\n');
  const analysis = analyzeText(parsed.text);
  const payload = {
    tool: 'OpenProcureLint',
    engineVersion: ENGINE_VERSION,
    analyzedAt: new Date().toISOString(),
    document: {
      fileName: basename(filePath),
      format: parsed.format,
      pages: parsed.pages,
      warnings: parsed.warnings,
      extraction: parsed.extraction,
    },
    analysis,
  };
  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`${basename(filePath)} · ${parsed.format}${parsed.pages ? ` · ${parsed.pages}쪽` : ''}`);
    console.log(`Vendor Lock-in Score: ${analysis.score}/100 · ${analysis.levelLabel}`);
    console.log(`추출 신뢰도: ${parsed.extraction.extractionStrength}/100 · 근거 강도: ${analysis.evidenceStrength || '탐지 없음'}`);
    for (const finding of analysis.findings) {
      console.log(`${finding.impact > 0 ? '+' : ''}${finding.impact}  ${finding.title} · ${finding.contextLabel}`);
      console.log(`    ${finding.snippet}`);
    }
    if (parsed.warnings.length) console.log(`주의: ${parsed.warnings.join(' ')}`);
  }
  if (typeof failOn === 'number' && analysis.score >= failOn) process.exitCode = 2;
} catch (error) {
  if (!jsonOutput) process.stderr.write('\n');
  console.error(error instanceof Error ? error.message : '문서를 분석하지 못했습니다.');
  process.exitCode = 1;
}
