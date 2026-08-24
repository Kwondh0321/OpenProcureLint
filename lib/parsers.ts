export type DocumentFormat = 'PDF' | 'HWP' | 'HWPX';
export type ExtractionMethod = 'native' | 'ocr' | 'hybrid';

export interface ExtractionStats {
  method: ExtractionMethod;
  nativeCharacters: number;
  ocrCharacters: number;
  ocrPages: number;
  sparsePages: number;
  embeddedImagesAnalyzed: number;
  structuredControls: number;
  extractionStrength: number;
}

export interface ParsedDocument {
  text: string;
  format: DocumentFormat;
  pages?: number;
  warnings: string[];
  extraction: ExtractionStats;
}

export type ProgressCallback = (progress: number, message: string) => void;

export interface ParseOptions {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  enableOcr?: boolean;
}

export interface DocumentFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface ImageCandidate {
  bytes: Uint8Array;
  mimeType: string;
  name: string;
}

interface OcrText {
  text: string;
  confidence: number;
}

interface HwpSectionResult {
  paragraphs: string[];
  structuredControls: number;
  nestedParagraphs: number;
}

const MAX_FILE_SIZE = 30 * 1024 * 1024;
const MAX_TEXT_LENGTH = 8_000_000;
const MAX_PDF_PAGES = 500;
const MAX_AUTO_OCR_PAGES = 40;
const MAX_EMBEDDED_IMAGES = 6;
const MAX_CONTAINER_ENTRIES = 5_000;
const MAX_UNCOMPRESSED_SIZE = 120 * 1024 * 1024;
const MAX_SINGLE_ENTRY_SIZE = 30 * 1024 * 1024;
const SPARSE_PAGE_CHARACTERS = 36;

function abortError(): Error {
  const error = new Error('분석이 취소되었습니다.');
  error.name = 'AbortError';
  return error;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

function validateFileMetadata(file: DocumentFile): 'pdf' | 'hwp' | 'hwpx' {
  if (file.size <= 0) throw new Error('빈 파일은 분석할 수 없습니다.');
  if (file.size > MAX_FILE_SIZE) throw new Error('파일 크기는 30MB를 넘을 수 없습니다.');
  const extension = extensionOf(file.name);
  if (extension !== 'pdf' && extension !== 'hwp' && extension !== 'hwpx') {
    throw new Error('PDF, HWP, HWPX 파일만 분석할 수 있습니다.');
  }
  return extension;
}

function validateMagic(bytes: Uint8Array, extension: 'pdf' | 'hwp' | 'hwpx'): void {
  const pdf = bytes.byteLength >= 5 && new TextDecoder('ascii').decode(bytes.subarray(0, 5)) === '%PDF-';
  const ole = bytes.byteLength >= 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((value, index) => bytes[index] === value);
  const zip = bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]);
  if ((extension === 'pdf' && !pdf) || (extension === 'hwp' && !ole) || (extension === 'hwpx' && !zip)) {
    throw new Error(`확장자와 실제 파일 형식이 일치하지 않습니다. 올바른 ${extension.toUpperCase()} 파일을 선택해 주세요.`);
  }
}

function compactLength(text: string): number {
  return text.replace(/\s/g, '').length;
}

function validateExtractedText(text: string, format: DocumentFormat): void {
  if (compactLength(text) < 40) {
    if (format === 'PDF') throw new Error('텍스트와 OCR 결과를 찾지 못했습니다. 해상도가 더 높은 문서로 다시 시도해 주세요.');
    throw new Error(`${format} 본문을 읽지 못했습니다. 암호화·배포용 문서이거나 지원하지 않는 문서 버전일 수 있습니다.`);
  }
}

function normalizeExtractedText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{3,}/g, '  ')
    .slice(0, MAX_TEXT_LENGTH);
}

function uniqueAppend(base: string, addition: string): string {
  const clean = addition.replace(/\s+/g, ' ').trim();
  if (clean.length < 20) return base;
  const fingerprint = clean.slice(0, 100).toLowerCase();
  if (base.replace(/\s+/g, ' ').toLowerCase().includes(fingerprint)) return base;
  return `${base.trim()}\n${clean}`.trim();
}

async function createOcrWorker(onProgress?: ProgressCallback): Promise<Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>> {
  const { createWorker } = await import('tesseract.js');
  return createWorker(['kor', 'eng'], 1, {
    logger: (message) => {
      if (message.status === 'loading language traineddata') {
        onProgress?.(34, `한국어·영어 OCR 모델 준비 중 ${Math.round(message.progress * 100)}%`);
      }
    },
  });
}

async function recognizeCanvas(
  worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>,
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): Promise<OcrText> {
  assertNotAborted(signal);
  const result = await worker.recognize(canvas, { rotateAuto: true });
  assertNotAborted(signal);
  return { text: normalizeExtractedText(result.data.text), confidence: Math.max(0, Math.min(100, Math.round(result.data.confidence))) };
}

async function recognizeImageCandidate(
  worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>,
  candidate: ImageCandidate,
  signal?: AbortSignal,
): Promise<OcrText | null> {
  assertNotAborted(signal);
  if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return null;
  const imageBuffer = Uint8Array.from(candidate.bytes).buffer;
  const blob = new Blob([imageBuffer], { type: candidate.mimeType });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return null;
  }
  try {
    if (bitmap.width * bitmap.height < 240_000 || bitmap.width < 400 || bitmap.height < 220) return null;
    const maxSide = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1.6, 2400 / maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return recognizeCanvas(worker, canvas, signal);
  } finally {
    bitmap.close();
  }
}

async function ocrEmbeddedImages(
  candidates: ImageCandidate[],
  baseText: string,
  options: ParseOptions,
  progressStart: number,
  progressEnd: number,
): Promise<{ text: string; characters: number; images: number; averageConfidence: number; warning?: string }> {
  if (!options.enableOcr || typeof window === 'undefined' || !candidates.length) {
    return { text: baseText, characters: 0, images: 0, averageConfidence: 0 };
  }
  const selected = candidates.slice(0, MAX_EMBEDDED_IMAGES);
  let worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null = null;
  let text = baseText;
  let characters = 0;
  let images = 0;
  let confidenceTotal = 0;
  try {
    worker = await createOcrWorker(options.onProgress);
    for (let index = 0; index < selected.length; index += 1) {
      assertNotAborted(options.signal);
      options.onProgress?.(
        progressStart + Math.round(((index + 1) / selected.length) * (progressEnd - progressStart)),
        `${index + 1}/${selected.length}개 문서 내 이미지 OCR 중`,
      );
      const result = await recognizeImageCandidate(worker, selected[index], options.signal);
      if (!result || compactLength(result.text) < 20) continue;
      const merged = uniqueAppend(text, result.text);
      if (merged === text) continue;
      text = merged;
      characters += compactLength(result.text);
      confidenceTotal += result.confidence;
      images += 1;
    }
    return {
      text,
      characters,
      images,
      averageConfidence: images ? Math.round(confidenceTotal / images) : 0,
      warning: candidates.length > MAX_EMBEDDED_IMAGES ? `문서 내 이미지 ${candidates.length}개 중 큰 이미지 ${MAX_EMBEDDED_IMAGES}개까지 OCR했습니다.` : undefined,
    };
  } catch (error) {
    if (options.signal?.aborted) throw abortError();
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return { text: baseText, characters: 0, images: 0, averageConfidence: 0, warning: '문서 내 이미지 OCR을 완료하지 못해 구조화된 텍스트만 분석했습니다.' };
  } finally {
    await worker?.terminate().catch(() => undefined);
  }
}

async function extractPdf(arrayBuffer: ArrayBuffer, options: ParseOptions): Promise<ParsedDocument> {
  const { onProgress, signal } = options;
  onProgress?.(8, 'PDF 구조를 읽는 중');
  assertNotAborted(signal);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined') {
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    if (typeof worker.default === 'string') pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  if (pdf.numPages > MAX_PDF_PAGES) {
    await pdf.destroy();
    throw new Error(`PDF는 최대 ${MAX_PDF_PAGES}쪽까지 분석할 수 있습니다.`);
  }

  const pages: string[] = [];
  const sparsePageNumbers: number[] = [];
  let nativeCharacters = 0;
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    assertNotAborted(signal);
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = normalizeExtractedText(content.items
      .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : ''))
      .join(''));
    pages.push(pageText);
    nativeCharacters += compactLength(pageText);
    if (compactLength(pageText) < SPARSE_PAGE_CHARACTERS) sparsePageNumbers.push(pageNumber);
    onProgress?.(8 + Math.round((pageNumber / pdf.numPages) * 38), `${pageNumber}/${pdf.numPages}쪽 텍스트 추출 중`);
  }

  const warnings: string[] = [];
  let ocrCharacters = 0;
  let ocrConfidenceTotal = 0;
  let ocrPages = 0;
  const ocrTargets = sparsePageNumbers.slice(0, MAX_AUTO_OCR_PAGES);
  if (options.enableOcr && typeof window !== 'undefined' && ocrTargets.length) {
    let worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null = null;
    try {
      onProgress?.(48, `텍스트가 부족한 ${ocrTargets.length}쪽에 OCR 준비 중`);
      worker = await createOcrWorker(onProgress);
      for (let index = 0; index < ocrTargets.length; index += 1) {
        assertNotAborted(signal);
        const pageNumber = ocrTargets[index];
        const page = await pdf.getPage(pageNumber);
        const initialViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2.4, 2800 / Math.max(initialViewport.width, initialViewport.height));
        const viewport = page.getViewport({ scale: Math.max(1.6, scale) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) continue;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        onProgress?.(50 + Math.round(((index + 1) / ocrTargets.length) * 38), `${index + 1}/${ocrTargets.length}쪽 한국어·영어 OCR 중`);
        const result = await recognizeCanvas(worker, canvas, signal);
        if (compactLength(result.text) >= 20) {
          pages[pageNumber - 1] = uniqueAppend(pages[pageNumber - 1], result.text);
          ocrCharacters += compactLength(result.text);
          ocrConfidenceTotal += result.confidence;
          ocrPages += 1;
        }
        canvas.width = 1;
        canvas.height = 1;
      }
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      warnings.push('OCR 모델을 불러오지 못해 PDF의 텍스트 레이어만 분석했습니다. 네트워크 연결을 확인해 주세요.');
    } finally {
      await worker?.terminate().catch(() => undefined);
    }
  }

  if (sparsePageNumbers.length > MAX_AUTO_OCR_PAGES) {
    warnings.push(`텍스트가 부족한 ${sparsePageNumbers.length}쪽 중 ${MAX_AUTO_OCR_PAGES}쪽까지 자동 OCR했습니다. 대용량 스캔 문서는 분할하면 전체를 분석할 수 있습니다.`);
  } else if (sparsePageNumbers.length && !ocrPages) {
    warnings.push(`텍스트가 거의 없는 페이지 ${sparsePageNumbers.length}쪽은 이미지일 수 있으며 OCR 결과가 충분하지 않았습니다.`);
  }

  const text = normalizeExtractedText(pages.join('\n\f\n'));
  const pageCount = pdf.numPages;
  await pdf.destroy();
  validateExtractedText(text, 'PDF');
  const averageOcrConfidence = ocrPages ? Math.round(ocrConfidenceTotal / ocrPages) : 0;
  const nativeCoverage = pageCount ? (pageCount - sparsePageNumbers.length) / pageCount : 0;
  const extractionStrength = Math.max(35, Math.min(98, Math.round(nativeCoverage * 96 + (1 - nativeCoverage) * (averageOcrConfidence || 45))));
  return {
    text,
    format: 'PDF',
    pages: pageCount,
    warnings,
    extraction: {
      method: ocrPages ? (nativeCharacters ? 'hybrid' : 'ocr') : 'native',
      nativeCharacters,
      ocrCharacters,
      ocrPages,
      sparsePages: sparsePageNumbers.length,
      embeddedImagesAnalyzed: 0,
      structuredControls: 0,
      extractionStrength,
    },
  };
}

function toUint8Array(content: number[] | Uint8Array): Uint8Array {
  return content instanceof Uint8Array ? content : Uint8Array.from(content);
}

function decodeHwpParagraph(payload: Uint8Array): string {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const units: number[] = [];
  const extendedControls = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23]);
  for (let offset = 0; offset + 1 < payload.byteLength; offset += 2) {
    const code = view.getUint16(offset, true);
    if (code < 32) {
      if (code === 10 || code === 13) units.push(10);
      else units.push(32);
      if (extendedControls.has(code)) offset += 14;
      continue;
    }
    if (code !== 0xffff) units.push(code);
  }
  const chunkSize = 8192;
  let text = '';
  for (let index = 0; index < units.length; index += chunkSize) text += String.fromCharCode(...units.slice(index, index + chunkSize));
  return normalizeExtractedText(text).replace(/[ \t]{2,}/g, ' ').trim();
}

function parseHwpSection(bytes: Uint8Array): HwpSectionResult {
  const paragraphs: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let structuredControls = 0;
  let nestedParagraphs = 0;
  while (offset + 4 <= bytes.byteLength) {
    const header = view.getUint32(offset, true);
    offset += 4;
    const tagId = header & 0x3ff;
    const level = (header >>> 10) & 0x3ff;
    let size = (header >>> 20) & 0xfff;
    if (size === 0xfff) {
      if (offset + 4 > bytes.byteLength) break;
      size = view.getUint32(offset, true);
      offset += 4;
    }
    if (offset + size > bytes.byteLength) break;
    if ([71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99].includes(tagId)) {
      structuredControls += 1;
    }
    if (tagId === 67 && size > 0) {
      const paragraph = decodeHwpParagraph(bytes.subarray(offset, offset + size));
      if (paragraph) {
        paragraphs.push(paragraph);
        if (level > 1) nestedParagraphs += 1;
      }
    }
    offset += size;
  }
  return { paragraphs, structuredControls, nestedParagraphs };
}

function sniffImage(bytes: Uint8Array, name: string): ImageCandidate | null {
  if (bytes.byteLength < 4_000) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, name, mimeType: 'image/png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, name, mimeType: 'image/jpeg' };
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return { bytes, name, mimeType: 'image/bmp' };
  if ((bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d)) return { bytes, name, mimeType: 'image/tiff' };
  if (new TextDecoder('ascii').decode(bytes.subarray(0, 4)) === 'RIFF' && new TextDecoder('ascii').decode(bytes.subarray(8, 12)) === 'WEBP') {
    return { bytes, name, mimeType: 'image/webp' };
  }
  return null;
}

async function extractHwp(arrayBuffer: ArrayBuffer, options: ParseOptions): Promise<ParsedDocument> {
  const { onProgress, signal } = options;
  onProgress?.(10, 'HWP 컨테이너를 여는 중');
  assertNotAborted(signal);
  const [CFB, pakoModule] = await Promise.all([import('cfb'), import('pako')]);
  const pako = pakoModule.default;
  const cfb = CFB.read(new Uint8Array(arrayBuffer), { type: 'array' });
  if (cfb.FullPaths.length > MAX_CONTAINER_ENTRIES) throw new Error('HWP 내부 항목이 비정상적으로 많아 안전을 위해 분석을 중단했습니다.');
  const totalStreamSize = cfb.FileIndex.reduce((sum, entry) => sum + (typeof entry.size === 'number' ? entry.size : 0), 0);
  if (totalStreamSize > MAX_UNCOMPRESSED_SIZE) throw new Error('HWP 압축 해제 크기가 안전 한도를 초과했습니다.');
  const headerIndex = cfb.FullPaths.findIndex((path) => /\/FileHeader$/i.test(path));
  if (headerIndex < 0) throw new Error('HWP 5.x 파일 헤더를 찾지 못했습니다. HWPX로 저장한 뒤 다시 시도해 주세요.');
  const header = toUint8Array(cfb.FileIndex[headerIndex].content);
  const signature = new TextDecoder('ascii').decode(header.subarray(0, 17));
  if (!signature.startsWith('HWP Document File')) throw new Error('지원하지 않는 HWP 형식입니다. HWP 5.x 또는 HWPX 파일을 사용해 주세요.');
  if (header.byteLength < 40) throw new Error('손상된 HWP 파일 헤더입니다.');
  const flags = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(36, true);
  const compressed = Boolean(flags & 0x01);
  const passwordEncrypted = Boolean(flags & 0x02);
  const distributionDocument = Boolean(flags & 0x04);
  if (passwordEncrypted || distributionDocument) throw new Error('암호화 또는 배포용 HWP는 본문을 해제할 수 없습니다. 편집 가능한 사본으로 다시 시도해 주세요.');

  const sectionIndexes = cfb.FullPaths
    .map((path, index) => ({ path, index }))
    .filter(({ path }) => /\/BodyText\/Section\d+$/i.test(path))
    .sort((a, b) => Number(a.path.match(/Section(\d+)$/i)?.[1] ?? 0) - Number(b.path.match(/Section(\d+)$/i)?.[1] ?? 0));
  if (!sectionIndexes.length) throw new Error('HWP 본문 섹션을 찾지 못했습니다.');

  const sections: string[] = [];
  let structuredControls = 0;
  let nestedParagraphs = 0;
  sectionIndexes.forEach(({ index }, position) => {
    assertNotAborted(signal);
    const raw = toUint8Array(cfb.FileIndex[index].content);
    let sectionBytes: Uint8Array;
    try {
      sectionBytes = compressed ? pako.inflateRaw(raw) : raw;
    } catch {
      throw new Error('HWP 본문 압축을 해제하지 못했습니다. 손상되었거나 지원하지 않는 문서일 수 있습니다.');
    }
    if (sectionBytes.byteLength > MAX_SINGLE_ENTRY_SIZE) throw new Error('HWP 본문 섹션이 안전 한도를 초과했습니다.');
    const parsed = parseHwpSection(sectionBytes);
    sections.push(parsed.paragraphs.join('\n'));
    structuredControls += parsed.structuredControls;
    nestedParagraphs += parsed.nestedParagraphs;
    onProgress?.(18 + Math.round(((position + 1) / sectionIndexes.length) * 57), `${position + 1}/${sectionIndexes.length}개 HWP 본문·표·글상자 분석 중`);
  });

  const imageCandidates: ImageCandidate[] = [];
  cfb.FullPaths.forEach((path, index) => {
    if (!/\/BinData\//i.test(path) || imageCandidates.length >= MAX_EMBEDDED_IMAGES * 2) return;
    const raw = toUint8Array(cfb.FileIndex[index].content);
    let image = sniffImage(raw, path);
    if (!image && compressed) {
      try {
        image = sniffImage(pako.inflateRaw(raw), path);
      } catch {
        image = null;
      }
    }
    if (image) imageCandidates.push(image);
  });

  const nativeText = normalizeExtractedText(sections.join('\n\f\n'));
  validateExtractedText(nativeText, 'HWP');
  const imageOcr = await ocrEmbeddedImages(imageCandidates, nativeText, options, 76, 91);
  const warnings: string[] = [];
  if (nestedParagraphs) warnings.push(`표·글상자 등 중첩 구조의 문단 ${nestedParagraphs}개를 포함했습니다. 배치 순서는 원본 화면과 다를 수 있습니다.`);
  if (imageOcr.warning) warnings.push(imageOcr.warning);
  return {
    text: normalizeExtractedText(imageOcr.text),
    format: 'HWP',
    warnings,
    extraction: {
      method: imageOcr.images ? 'hybrid' : 'native',
      nativeCharacters: compactLength(nativeText),
      ocrCharacters: imageOcr.characters,
      ocrPages: 0,
      sparsePages: 0,
      embeddedImagesAnalyzed: imageOcr.images,
      structuredControls,
      extractionStrength: imageOcr.images ? Math.round((90 + imageOcr.averageConfidence) / 2) : 90,
    },
  };
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function extractHwpxParagraphs(xml: string): { paragraphs: string[]; controls: number } {
  if (typeof DOMParser !== 'undefined') {
    const documentNode = new DOMParser().parseFromString(xml, 'application/xml');
    if (documentNode.querySelector('parsererror')) throw new Error('HWPX 본문 XML을 해석하지 못했습니다.');
    const paragraphs = Array.from(documentNode.getElementsByTagNameNS('*', 'p')).map((paragraph) => {
      const fragments = Array.from(paragraph.getElementsByTagNameNS('*', 't')).map((node) => node.textContent ?? '');
      return fragments.join('');
    }).filter(Boolean);
    const controls = ['tbl', 'shape', 'rect', 'ellipse', 'line', 'pic', 'container', 'header', 'footer']
      .reduce((sum, name) => sum + documentNode.getElementsByTagNameNS('*', name).length, 0);
    return { paragraphs, controls };
  }
  const paragraphs = Array.from(xml.matchAll(/<(?:[\w-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?p>/gi)).map((paragraphMatch) => {
    const fragments = Array.from(paragraphMatch[1].matchAll(/<(?:[\w-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?t>/gi));
    return fragments.map((fragment) => decodeXmlEntities(fragment[1].replace(/<[^>]+>/g, ''))).join('');
  }).filter(Boolean);
  const controls = (xml.match(/<(?:[\w-]+:)?(?:tbl|shape|rect|ellipse|line|pic|container|header|footer)\b/gi) ?? []).length;
  return { paragraphs, controls };
}

function getZipEntrySize(entry: unknown): number {
  if (!entry || typeof entry !== 'object' || !('_data' in entry)) return 0;
  const data = (entry as { _data?: { uncompressedSize?: unknown } })._data;
  return typeof data?.uncompressedSize === 'number' ? data.uncompressedSize : 0;
}

async function extractHwpx(arrayBuffer: ArrayBuffer, options: ParseOptions): Promise<ParsedDocument> {
  const { onProgress, signal } = options;
  onProgress?.(10, 'HWPX 패키지를 여는 중');
  assertNotAborted(signal);
  const { default: JSZip } = await import('jszip');
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>;
  try {
    zip = await JSZip.loadAsync(arrayBuffer, { checkCRC32: true });
  } catch {
    throw new Error('HWPX 패키지를 열지 못했습니다. 암호화되었거나 손상된 파일일 수 있습니다.');
  }
  const paths = Object.keys(zip.files);
  if (paths.length > MAX_CONTAINER_ENTRIES) throw new Error('HWPX 내부 항목이 비정상적으로 많아 안전을 위해 분석을 중단했습니다.');
  let totalSize = 0;
  paths.forEach((path) => {
    const size = getZipEntrySize(zip.files[path]);
    if (size > MAX_SINGLE_ENTRY_SIZE) throw new Error(`HWPX 내부 파일 ${path}의 압축 해제 크기가 안전 한도를 초과했습니다.`);
    totalSize += size;
  });
  if (totalSize > MAX_UNCOMPRESSED_SIZE) throw new Error('HWPX 압축 해제 크기가 안전 한도를 초과했습니다.');

  const sectionFiles = paths
    .filter((path) => /^Contents\/section\d+\.xml$/i.test(path))
    .sort((a, b) => Number(a.match(/section(\d+)/i)?.[1] ?? 0) - Number(b.match(/section(\d+)/i)?.[1] ?? 0));
  if (!sectionFiles.length) throw new Error('HWPX 본문 XML을 찾지 못했습니다.');
  const sections: string[] = [];
  let structuredControls = 0;
  for (let index = 0; index < sectionFiles.length; index += 1) {
    assertNotAborted(signal);
    const xml = await zip.files[sectionFiles[index]].async('text');
    const parsed = extractHwpxParagraphs(xml);
    sections.push(parsed.paragraphs.join('\n'));
    structuredControls += parsed.controls;
    onProgress?.(18 + Math.round(((index + 1) / sectionFiles.length) * 57), `${index + 1}/${sectionFiles.length}개 HWPX 본문·표·글상자 분석 중`);
  }

  const imageCandidates: ImageCandidate[] = [];
  const imagePaths = paths.filter((path) => /^BinData\/.*\.(?:png|jpe?g|bmp|tiff?|webp)$/i.test(path)).slice(0, MAX_EMBEDDED_IMAGES * 2);
  for (const path of imagePaths) {
    assertNotAborted(signal);
    const bytes = await zip.files[path].async('uint8array');
    const candidate = sniffImage(bytes, path);
    if (candidate) imageCandidates.push(candidate);
  }

  const nativeText = normalizeExtractedText(sections.join('\n\f\n'));
  validateExtractedText(nativeText, 'HWPX');
  const imageOcr = await ocrEmbeddedImages(imageCandidates, nativeText, options, 76, 91);
  const warnings: string[] = [];
  if (structuredControls) warnings.push(`표·글상자·도형 등 구조 요소 ${structuredControls}개 안의 문단을 포함했습니다. 배치 순서는 원본 화면과 다를 수 있습니다.`);
  if (imageOcr.warning) warnings.push(imageOcr.warning);
  return {
    text: normalizeExtractedText(imageOcr.text),
    format: 'HWPX',
    warnings,
    extraction: {
      method: imageOcr.images ? 'hybrid' : 'native',
      nativeCharacters: compactLength(nativeText),
      ocrCharacters: imageOcr.characters,
      ocrPages: 0,
      sparsePages: 0,
      embeddedImagesAnalyzed: imageOcr.images,
      structuredControls,
      extractionStrength: imageOcr.images ? Math.round((96 + imageOcr.averageConfidence) / 2) : 96,
    },
  };
}

export async function extractDocument(file: DocumentFile, optionsOrProgress: ParseOptions | ProgressCallback = {}): Promise<ParsedDocument> {
  const extension = validateFileMetadata(file);
  const options: ParseOptions = typeof optionsOrProgress === 'function'
    ? { onProgress: optionsOrProgress, enableOcr: true }
    : { enableOcr: true, ...optionsOrProgress };
  options.onProgress?.(3, '파일 형식과 안전성을 확인하는 중');
  assertNotAborted(options.signal);
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  validateMagic(bytes, extension);
  assertNotAborted(options.signal);
  if (extension === 'pdf') return extractPdf(arrayBuffer, options);
  if (extension === 'hwp') return extractHwp(arrayBuffer, options);
  return extractHwpx(arrayBuffer, options);
}

export const parserLimits = {
  maxFileSize: MAX_FILE_SIZE,
  maxPdfPages: MAX_PDF_PAGES,
  maxAutoOcrPages: MAX_AUTO_OCR_PAGES,
  maxUncompressedSize: MAX_UNCOMPRESSED_SIZE,
  maxContainerEntries: MAX_CONTAINER_ENTRIES,
} as const;

export const parserTesting = { decodeHwpParagraph, parseHwpSection, extractHwpxParagraphs, validateMagic };
