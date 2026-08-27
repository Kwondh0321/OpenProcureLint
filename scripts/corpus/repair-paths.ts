import { createHash } from 'node:crypto';
import { access, readFile, readdir, rename } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { corpusFileName, type CorpusRecord } from '../../lib/corpus.ts';
import { corpusRootFromArgs, readJsonLines, writeJsonLinesAtomic } from './common.ts';

async function exists(path: string): Promise<boolean> {
  return access(path).then(() => true).catch(() => false);
}

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const manifestPath = join(corpusRoot, 'manifests', 'documents.jsonl');
  const records = await readJsonLines<CorpusRecord>(manifestPath);
  let repaired = 0;
  for (const record of records) {
    const currentPath = resolve(corpusRoot, record.localPath);
    const directory = dirname(currentPath);
    const marker = `_${record.candidateId.slice(0, 8)}_`;
    const entries = await readdir(directory).catch(() => []);
    const matches = entries.filter((entry) => entry.normalize('NFC').includes(marker));
    if (matches.length !== 1) continue;
    const discoveredPath = join(directory, matches[0]);
    const bytes = await readFile(discoveredPath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== record.sha256) continue;
    const targetPath = join(directory, corpusFileName(record, record.detectedFormat));
    if (matches[0].normalize('NFC') !== corpusFileName(record, record.detectedFormat).normalize('NFC')) await rename(discoveredPath, targetPath);
    const storedEntries = await readdir(directory);
    const storedMatches = storedEntries.filter((entry) => entry.normalize('NFC').includes(marker));
    if (storedMatches.length !== 1) continue;
    const actualLocalPath = relative(corpusRoot, join(directory, storedMatches[0])).normalize(process.platform === 'darwin' ? 'NFD' : 'NFC');
    if (record.localPath !== actualLocalPath) {
      record.localPath = actualLocalPath;
      repaired += 1;
    }
  }
  await writeJsonLinesAtomic(manifestPath, records);
  const unresolved = (await Promise.all(records.map(async (record) => await exists(resolve(corpusRoot, record.localPath)) ? 0 : 1)))
    .reduce<number>((sum, value) => sum + value, 0);
  console.log(`경로 복구 완료: ${repaired}건 · 미해결 ${unresolved}건`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
