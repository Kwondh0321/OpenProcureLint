import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import {
  apiResult,
  corpusFileName,
  detectDocumentFormat,
  extractCandidatesFromApiRow,
  normalizeApiItems,
  selectCorpusCandidates,
  stableHash,
  type CorpusCandidate,
  type CorpusConfig,
  type CorpusRecord,
} from '../../lib/corpus.ts';
import {
  argumentValue,
  asPositiveInteger,
  corpusRootFromArgs,
  hasArgument,
  loadLocalEnvironment,
  projectRoot,
  readJson,
  readJsonLines,
  writeJsonAtomic,
  writeJsonLinesAtomic,
} from './common.ts';

const API_BASE = 'https://apis.data.go.kr/1230000/ad/BidPublicInfoService';
const SOURCE_API_PAGE = 'https://www.data.go.kr/data/15129394/openapi.do';

interface CollectionState {
  schemaVersion: '1.0';
  updatedAt: string;
  completedWindows: string[];
  nextPageByWindow?: Record<string, number>;
  lastRunApiCalls: number;
  totalApiCallsObserved: number;
}

function normalizedServiceKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!trimmed.includes('%')) return trimmed;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function compactTimestamp(date: Date, endOfDay = false): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}${endOfDay ? '2359' : '0000'}`;
}

function dateWindows(startValue: string, endValue: string, windowDays: number): Array<{ start: Date; end: Date }> {
  const start = new Date(`${startValue}T00:00:00Z`);
  const normalizedEnd = endValue === 'today' ? new Date().toISOString().slice(0, 10) : endValue;
  const absoluteEnd = new Date(`${normalizedEnd}T23:59:59Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(absoluteEnd.getTime()) || start > absoluteEnd) {
    throw new Error('corpus-config.json의 dateRange가 올바르지 않습니다.');
  }
  const windows: Array<{ start: Date; end: Date }> = [];
  for (let cursor = start; cursor <= absoluteEnd;) {
    const end = new Date(Math.min(absoluteEnd.getTime(), cursor.getTime() + (windowDays - 1) * 86_400_000));
    windows.push({ start: new Date(cursor), end });
    cursor = new Date(end.getTime() + 86_400_000);
  }
  return windows;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function fetchApiPage(
  serviceKey: string,
  endpoint: string,
  params: Record<string, string>,
  delayMs: number,
): Promise<unknown> {
  const url = new URL(`${API_BASE}/${endpoint}`);
  url.searchParams.set('serviceKey', serviceKey);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt || delayMs) await sleep(attempt ? delayMs * 2 ** attempt : delayMs);
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'OpenProcureLint-corpus/0.3 (+https://openprocurelint.ssun7559.chatgpt.site)' },
        signal: AbortSignal.timeout(45_000),
      });
      if ([429, 500, 502, 503, 504].includes(response.status)) throw new Error(`일시적인 API 오류(HTTP ${response.status})`);
      if (!response.ok) throw new Error(`공공데이터 API가 HTTP ${response.status}를 반환했습니다.`);
      const text = await response.text();
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        const code = text.match(/<returnReasonCode>([^<]+)|<resultCode>([^<]+)/)?.slice(1).find(Boolean) ?? '';
        const message = text.match(/<returnAuthMsg>([^<]+)|<resultMsg>([^<]+)/)?.slice(1).find(Boolean) ?? 'JSON이 아닌 응답';
        throw new Error(`공공데이터 API 오류 ${code}: ${message}`);
      }
      const result = apiResult(payload);
      if (result.code && result.code !== '00' && result.code !== '0') throw new Error(`공공데이터 API 오류 ${result.code}: ${result.message}`);
      return payload;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt === 3 || /API 오류 (?:20|22|30|31)/.test(lastError.message)) break;
    }
  }
  throw new Error(`${endpoint} 호출 실패: ${lastError?.message ?? '알 수 없는 오류'}`);
}

async function discoverCandidates(
  config: CorpusConfig,
  serviceKey: string,
  candidatesPath: string,
  statePath: string,
): Promise<CorpusCandidate[]> {
  const candidates = hasArgument('refresh') ? [] : await readJsonLines<CorpusCandidate>(candidatesPath);
  let state = hasArgument('refresh') ? null : await readJson<CollectionState>(statePath).catch(() => null);
  state ??= { schemaVersion: '1.0', updatedAt: new Date().toISOString(), completedWindows: [], lastRunApiCalls: 0, totalApiCallsObserved: 0 };
  const completed = new Set(state.completedWindows);
  const knownIds = new Set(candidates.map((candidate) => candidate.candidateId));
  const windows = dateWindows(config.dateRange.start, config.dateRange.end, config.windowDays);
  const maxPagesPerWindow = asPositiveInteger(argumentValue('pages-per-window'), Number.MAX_SAFE_INTEGER);
  let apiCalls = 0;
  let stoppedByLimit = false;

  for (const operation of config.operations) {
    for (const window of windows) {
      const windowKey = `${operation.category}:${compactTimestamp(window.start)}:${compactTimestamp(window.end, true)}`;
      if (completed.has(windowKey)) continue;
      let page: number = state.nextPageByWindow?.[windowKey] ?? 1;
      let totalPages = 1;
      let pagesProcessed = 0;
      while (page <= totalPages && pagesProcessed < maxPagesPerWindow) {
        if (apiCalls >= config.maxApiCallsPerRun) {
          stoppedByLimit = true;
          break;
        }
        const payload = await fetchApiPage(serviceKey, operation.endpoint, {
          pageNo: String(page),
          numOfRows: String(config.pageSize),
          inqryDiv: '1',
          inqryBgnDt: compactTimestamp(window.start),
          inqryEndDt: compactTimestamp(window.end, true),
          type: 'json',
        }, config.requestDelayMs);
        apiCalls += 1;
        pagesProcessed += 1;
        const result = apiResult(payload);
        totalPages = Math.max(1, Math.ceil(result.totalCount / (result.numOfRows || config.pageSize)));
        for (const row of normalizeApiItems(payload)) {
          for (const candidate of extractCandidatesFromApiRow(row, operation.category, config.titleKeywords)) {
            if (!config.allowedFormats.includes(candidate.declaredFormat.toLowerCase() as 'pdf' | 'hwp' | 'hwpx')) continue;
            if (knownIds.has(candidate.candidateId)) continue;
            candidates.push(candidate);
            knownIds.add(candidate.candidateId);
          }
        }
        page += 1;
        state = {
          ...state,
          updatedAt: new Date().toISOString(),
          nextPageByWindow: { ...state.nextPageByWindow, [windowKey]: page },
          lastRunApiCalls: apiCalls,
          totalApiCallsObserved: state.totalApiCallsObserved + 1,
        };
        await writeJsonLinesAtomic(candidatesPath, candidates);
        await writeJsonAtomic(statePath, state);
        if (apiCalls % 10 === 0) console.log(`API ${apiCalls}회 · 후보 ${candidates.length.toLocaleString('ko-KR')}건 · ${operation.label} ${windowKey.split(':')[1]} page ${page - 1}/${totalPages}`);
      }
      if (stoppedByLimit) break;
      if (page <= totalPages) continue;
      completed.add(windowKey);
      const nextPageByWindow: Record<string, number> = { ...state.nextPageByWindow };
      delete nextPageByWindow[windowKey];
      state = {
        ...state,
        updatedAt: new Date().toISOString(),
        nextPageByWindow,
        completedWindows: [...completed].sort(),
        lastRunApiCalls: apiCalls,
      };
      await writeJsonAtomic(statePath, state);
    }
    if (stoppedByLimit) break;
  }
  await writeJsonLinesAtomic(candidatesPath, candidates);
  await writeJsonAtomic(statePath, {
    ...state,
    updatedAt: new Date().toISOString(),
    completedWindows: [...completed].sort(),
    lastRunApiCalls: apiCalls,
  });
  console.log(stoppedByLimit
    ? `이번 실행의 API 호출 상한 ${config.maxApiCallsPerRun}회에 도달했습니다. 다음 실행에서 이어받습니다.`
    : `메타데이터 탐색 완료: 후보 ${candidates.length.toLocaleString('ko-KR')}건`);
  return candidates;
}

function isAllowedDownloadUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'g2b.go.kr' || url.hostname.endsWith('.g2b.go.kr'));
  } catch {
    return false;
  }
}

function officialHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.hostname !== 'g2b.go.kr' && !url.hostname.endsWith('.g2b.go.kr')) return null;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return null;
  }
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error(`파일이 ${Math.round(maxBytes / 1024 / 1024)}MB 제한을 초과합니다.`);
  if (!response.body) throw new Error('빈 다운로드 응답입니다.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`파일이 ${Math.round(maxBytes / 1024 / 1024)}MB 제한을 초과합니다.`);
    }
    chunks.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function fetchOfficialAttachment(urlValue: string, maxBytes: number): Promise<Uint8Array> {
  let current = urlValue;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (!isAllowedDownloadUrl(current)) throw new Error('허용되지 않은 첨부파일 호스트 또는 HTTP URL입니다.');
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { 'User-Agent': 'OpenProcureLint-corpus/0.3 (+https://openprocurelint.ssun7559.chatgpt.site)' },
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('위치 정보 없는 리디렉션 응답입니다.');
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) throw new Error(`첨부파일 서버가 HTTP ${response.status}를 반환했습니다.`);
    return readBoundedResponse(response, maxBytes);
  }
  throw new Error('첨부파일 리디렉션 횟수가 너무 많습니다.');
}

async function downloadCandidate(candidate: CorpusCandidate, corpusRoot: string, config: CorpusConfig): Promise<CorpusRecord> {
  const attachmentUrl = officialHttpsUrl(candidate.attachmentUrl);
  if (!attachmentUrl) throw new Error('첨부파일 URL이 공식 나라장터 호스트가 아닙니다.');
  const bytes = await fetchOfficialAttachment(attachmentUrl, config.maxFileBytes);
  const detectedFormat = detectDocumentFormat(bytes, candidate.attachmentName);
  if (!detectedFormat) throw new Error('PDF/HWP/HWPX 매직 바이트를 확인하지 못했습니다.');
  if (detectedFormat !== candidate.declaredFormat) throw new Error(`확장자(${candidate.declaredFormat})와 실제 형식(${detectedFormat})이 다릅니다.`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const fileName = corpusFileName(candidate, detectedFormat);
  const absolutePath = resolve(corpusRoot, 'raw', candidate.noticeDate.slice(0, 4) || 'unknown', candidate.category, fileName);
  await mkdir(dirname(absolutePath), { recursive: true });
  const temporary = `${absolutePath}.${process.pid}.part`;
  await writeFile(temporary, bytes);
  await rename(temporary, absolutePath);
  const marker = `_${candidate.candidateId.slice(0, 8)}_`;
  const storedEntry = (await readdir(dirname(absolutePath))).find((entry) => entry.normalize('NFC').includes(marker));
  if (!storedEntry) throw new Error('저장 후 운영체제의 실제 파일명을 확인하지 못했습니다.');
  const storedPath = join(dirname(absolutePath), storedEntry);
  return {
    schemaVersion: '1.0', ...candidate,
    attachmentUrl,
    noticeUrl: officialHttpsUrl(candidate.noticeUrl) ?? candidate.noticeUrl,
    documentId: `${candidate.bidKey}-${sha256.slice(0, 16)}`,
    localPath: relative(corpusRoot, storedPath).normalize(process.platform === 'darwin' ? 'NFD' : 'NFC'),
    detectedFormat,
    byteSize: bytes.byteLength,
    sha256,
    fetchedAt: new Date().toISOString(),
    source: 'data.go.kr-g2b-api',
    sourceApi: SOURCE_API_PAGE,
  };
}

async function main(): Promise<void> {
  loadLocalEnvironment();
  const configPath = resolve(argumentValue('config') ?? join(projectRoot, 'data', 'corpus-config.json'));
  const storedConfig = await readJson<CorpusConfig>(configPath);
  const config: CorpusConfig = {
    ...storedConfig,
    dateRange: {
      start: argumentValue('from') ?? storedConfig.dateRange.start,
      end: argumentValue('to') ?? storedConfig.dateRange.end,
    },
    pageSize: asPositiveInteger(argumentValue('page-size'), storedConfig.pageSize),
    maxApiCallsPerRun: asPositiveInteger(argumentValue('max-api-calls'), storedConfig.maxApiCallsPerRun),
    operations: argumentValue('categories')
      ? storedConfig.operations.filter((operation) => new Set(argumentValue('categories')!.split(',').map((value) => value.trim())).has(operation.category))
      : storedConfig.operations,
  };
  if (!config.operations.length) throw new Error('--categories에 service, goods, construction, foreign, other 중 하나 이상을 지정해 주세요.');
  const corpusRoot = corpusRootFromArgs();
  const target = asPositiveInteger(argumentValue('target'), config.targetDocuments);
  const stateRoot = join(corpusRoot, 'state');
  const manifestPath = join(corpusRoot, 'manifests', 'documents.jsonl');
  const candidatesPath = join(stateRoot, 'candidates.jsonl');
  const failuresPath = join(stateRoot, 'download-failures.jsonl');
  const statePath = join(stateRoot, 'collection-state.json');
  await mkdir(stateRoot, { recursive: true });

  let candidates = await readJsonLines<CorpusCandidate>(candidatesPath);
  const metadataOnly = hasArgument('metadata-only');
  if (!candidates.length || hasArgument('refresh') || metadataOnly) {
    const serviceKey = normalizedServiceKey(process.env.DATA_GO_KR_SERVICE_KEY ?? '');
    if (!serviceKey) {
      throw new Error('DATA_GO_KR_SERVICE_KEY가 없습니다. data.go.kr에서 나라장터 입찰공고정보서비스 활용신청 후 환경변수로 설정해 주세요. 키 값은 로그에 기록하지 않습니다.');
    }
    candidates = await discoverCandidates(config, serviceKey, candidatesPath, statePath);
  }
  if (metadataOnly) return;

  const existing = await readJsonLines<CorpusRecord>(manifestPath);
  type FailureRecord = { candidateId: string; failedAt: string; error: string; attempts?: number };
  const failures = await readJsonLines<FailureRecord>(failuresPath);
  const existingCandidateIds = new Set(existing.map((record) => record.candidateId));
  const existingHashes = new Set(existing.map((record) => record.sha256));
  const failureById = new Map(failures.map((failure) => [failure.candidateId, failure]));
  const failedIds = new Set(failures.filter((failure) => failure.error === 'duplicate-sha256' || (failure.attempts ?? 1) >= 3).map((failure) => failure.candidateId));
  if (existing.length >= target) {
    console.log(`이미 ${existing.length.toLocaleString('ko-KR')}건이 있어 목표 ${target.toLocaleString('ko-KR')}건을 충족했습니다.`);
    return;
  }

  const remaining = target - existing.length;
  const desiredRiskTotal = Math.round(target * config.riskEnrichedRatio);
  const existingRisk = existing.filter((record) => record.riskEnriched).length;
  const riskNeeded = Math.max(0, Math.min(remaining, desiredRiskTotal - existingRisk));
  const pendingRiskRatio = remaining ? riskNeeded / remaining : 0;
  const ordered = selectCorpusCandidates(candidates.filter((candidate) => !existingCandidateIds.has(candidate.candidateId) && !failedIds.has(candidate.candidateId)), {
    target: Math.min(candidates.length, Math.max(remaining, Math.ceil(remaining * 1.5))),
    riskEnrichedRatio: pendingRiskRatio,
    maxPerAgency: config.maxDocumentsPerAgency,
    maxPerBid: config.maxAttachmentsPerBid,
  });
  console.log(`다운로드 시작: 기존 ${existing.length.toLocaleString('ko-KR')}건 · 대기 후보 ${ordered.length.toLocaleString('ko-KR')}건 · 목표 ${target.toLocaleString('ko-KR')}건 · 이번 위험층 목표 ${(pendingRiskRatio * 100).toFixed(1)}%`);
  const records = [...existing];
  const failureRecords = [...failures];
  const recordFailure = (failure: FailureRecord) => {
    const previous = failureById.get(failure.candidateId);
    const next = { ...failure, attempts: failure.error === 'duplicate-sha256' ? 3 : (previous?.attempts ?? (previous ? 1 : 0)) + 1 };
    failureById.set(failure.candidateId, next);
    const index = failureRecords.findIndex((entry) => entry.candidateId === failure.candidateId);
    if (index >= 0) failureRecords[index] = next;
    else failureRecords.push(next);
  };
  const concurrency = Math.max(1, Math.min(8, config.downloadConcurrency));
  let candidateIndex = 0;
  while (candidateIndex < ordered.length && records.length < target) {
    const capacity = Math.min(concurrency, target - records.length);
    const batch = ordered.slice(candidateIndex, candidateIndex + capacity);
    candidateIndex += batch.length;
    const settled: Array<{ candidate: CorpusCandidate; record?: CorpusRecord; error?: string }> = await Promise.all(batch.map(async (candidate) => {
      try {
        return { candidate, record: await downloadCandidate(candidate, corpusRoot, config) } as const;
      } catch (error) {
        return { candidate, error: error instanceof Error ? error.message : String(error) } as const;
      }
    }));
    for (const result of settled) {
      if (!result.record) {
        recordFailure({ candidateId: result.candidate.candidateId, failedAt: new Date().toISOString(), error: result.error ?? 'unknown-download-error' });
        continue;
      }
      if (existingHashes.has(result.record.sha256)) {
        await unlink(resolve(corpusRoot, result.record.localPath)).catch(() => undefined);
        recordFailure({ candidateId: result.candidate.candidateId, failedAt: new Date().toISOString(), error: 'duplicate-sha256' });
        continue;
      }
      records.push(result.record);
      existingHashes.add(result.record.sha256);
    }
    await writeJsonLinesAtomic(manifestPath, records);
    await writeJsonLinesAtomic(failuresPath, failureRecords);
    if (records.length % 25 < concurrency) console.log(`원문 ${records.length.toLocaleString('ko-KR')}/${target.toLocaleString('ko-KR')}건 · 실패/중복 ${failureRecords.length.toLocaleString('ko-KR')}건`);
  }
  console.log(`수집 종료: 고유 원문 ${records.length.toLocaleString('ko-KR')}건 (${stableHash(records.map((record) => record.sha256).sort().join('|')).slice(0, 12)} manifest fingerprint)`);
  if (records.length < target) console.log('목표에 못 미쳤습니다. 날짜 범위·후보 수를 늘리거나 실패 원인을 확인한 뒤 같은 명령을 다시 실행하면 이어받습니다.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
