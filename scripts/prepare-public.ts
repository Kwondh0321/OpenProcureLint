import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import JSZip from 'jszip';

const projectRoot = resolve(import.meta.dirname, '..');
const publicRoot = resolve(projectRoot, 'public');

cpSync(resolve(projectRoot, 'data/rules-ko.json'), resolve(publicRoot, 'rules-ko.json'));
cpSync(resolve(projectRoot, 'data/rules-ko.schema.json'), resolve(publicRoot, 'rules-ko.schema.json'));
cpSync(resolve(projectRoot, 'data/evaluation-results.json'), resolve(publicRoot, 'evaluation-results.json'));
cpSync(resolve(projectRoot, 'data/corpus-summary.json'), resolve(publicRoot, 'corpus-summary.json'));
cpSync(resolve(projectRoot, 'tests/fixtures/golden-cases.json'), resolve(publicRoot, 'golden-cases.json'));

const rootFiles = [
  '.gitignore',
  'CITATION.cff',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'NOTICE',
  'README.md',
  'SECURITY.md',
  'eslint.config.mjs',
  'next.config.ts',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'vite.config.ts',
  'vitest.config.ts',
];
const sourceDirectories = ['.github', 'app', 'cli', 'data', 'docs', 'lib', 'scripts', 'tests', 'types'];
const excludedNames = new Set(['node_modules', 'dist', '.next', '.vinext', 'coverage']);
const archiveName = 'openprocurelint-source-v0.2.0.zip';
const zip = new JSZip();
const deterministicArchiveDate = new Date('1980-01-01T00:00:00.000Z');

function addDirectory(directory: string): void {
  for (const entry of readdirSync(directory)) {
    if (excludedNames.has(entry) || entry.endsWith(' 2.tsx') || entry.endsWith(' 2.css')) continue;
    const absolute = resolve(directory, entry);
    const archivePath = relative(projectRoot, absolute).replaceAll('\\', '/');
    if (archivePath === `public/${archiveName}` || archivePath === 'public/rules-ko.json' || archivePath === 'public/rules-ko.schema.json' || archivePath === 'public/evaluation-results.json' || archivePath === 'public/corpus-summary.json' || archivePath === 'public/golden-cases.json') continue;
    if (statSync(absolute).isDirectory()) addDirectory(absolute);
    else zip.file(archivePath, readFileSync(absolute), { createFolders: false, date: deterministicArchiveDate });
  }
}

for (const file of rootFiles) {
  const absolute = resolve(projectRoot, file);
  if (existsSync(absolute)) zip.file(file, readFileSync(absolute), { createFolders: false, date: deterministicArchiveDate });
}
for (const directory of sourceDirectories) addDirectory(resolve(projectRoot, directory));

const archive = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } });
writeFileSync(resolve(publicRoot, archiveName), archive);
console.log(`Prepared public rule pack, evaluation set, and ${archiveName}`);
