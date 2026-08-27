import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const projectRoot = resolve(import.meta.dirname, '..', '..');
export const defaultCorpusRoot = resolve(projectRoot, '..', 'corpus');

export function loadLocalEnvironment(): void {
  if (process.env.DATA_GO_KR_SERVICE_KEY) return;
  try {
    process.loadEnvFile(resolve(projectRoot, '.env.local'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function argumentValue(name: string): string | undefined {
  const direct = process.argv.find((argument) => argument.startsWith(`--${name}=`));
  if (direct) return direct.slice(name.length + 3);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function hasArgument(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

export function corpusRootFromArgs(): string {
  return resolve(argumentValue('root') ?? process.env.OPENPROCURELINT_CORPUS_ROOT ?? defaultCorpusRoot);
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

export async function readJsonLines<T>(path: string): Promise<T[]> {
  try {
    return (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).map((line, index) => {
      try {
        return JSON.parse(line) as T;
      } catch (error) {
        throw new Error(`${path}의 ${index + 1}번째 JSONL 행을 읽지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
}

export async function writeJsonLinesAtomic(path: string, values: unknown[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, values.map((value) => JSON.stringify(value)).join('\n') + (values.length ? '\n' : ''), 'utf8');
  await rename(temporary, path);
}

export function asPositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function fileArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
