export interface ParsedDocument {
  text: string;
  format: 'PDF' | 'HWP' | 'HWPX';
  pages?: number;
  warnings: string[];
}

export type ProgressCallback = (progress: number, message: string) => void;

const MAX_FILE_SIZE = 30 * 1024 * 1024;

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

function validateFile(file: File): 'pdf' | 'hwp' | 'hwpx' {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error('파일 크기는 30MB를 넘을 수 없습니다.');
  }
  const extension = extensionOf(file.name);
  if (extension !== 'pdf' && extension !== 'hwp' && extension !== 'hwpx') {
    throw new Error('PDF, HWP, HWPX 파일만 분석할 수 있습니다.');
  }
  return extension;
}

function validateExtractedText(text: string, format: string): void {
  const compactLength = text.replace(/\s/g, '').length;
  if (compactLength < 40) {
    if (format === 'PDF') {
      throw new Error('텍스트 레이어를 찾지 못했습니다. 이미지로 스캔된 PDF는 OCR 처리 후 다시 시도해 주세요.');
    }
    throw new Error(`${format} 본문을 읽지 못했습니다. 암호화·배포용 문서이거나 지원하지 않는 문서 버전일 수 있습니다.`);
  }
}

async function extractPdf(arrayBuffer: ArrayBuffer, onProgress?: ProgressCallback): Promise<ParsedDocument> {
  onProgress?.(10, 'PDF 구조를 읽는 중');
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (typeof worker.default === 'string') pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : ''))
      .join('')
      .replace(/[ \t]+\n/g, '\n');
    pages.push(pageText);
    onProgress?.(10 + Math.round((pageNumber / pdf.numPages) * 72), `${pageNumber}/${pdf.numPages}쪽 텍스트 추출 중`);
  }

  const text = pages.join('\n\f\n');
  validateExtractedText(text, 'PDF');
  const warnings: string[] = [];
  const sparsePages = pages.filter((page) => page.replace(/\s/g, '').length < 20).length;
  if (sparsePages > 0) warnings.push(`텍스트가 거의 없는 페이지 ${sparsePages}쪽은 이미지 또는 표일 수 있습니다.`);
  await pdf.destroy();
  return { text, format: 'PDF', pages: pdf.numPages, warnings };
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
    if (code === 0xffff) continue;
    units.push(code);
  }

  const chunkSize = 8192;
  let text = '';
  for (let index = 0; index < units.length; index += chunkSize) {
    text += String.fromCharCode(...units.slice(index, index + chunkSize));
  }
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

function parseHwpSection(bytes: Uint8Array): string[] {
  const paragraphs: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  while (offset + 4 <= bytes.byteLength) {
    const header = view.getUint32(offset, true);
    offset += 4;
    const tagId = header & 0x3ff;
    let size = (header >>> 20) & 0xfff;
    if (size === 0xfff) {
      if (offset + 4 > bytes.byteLength) break;
      size = view.getUint32(offset, true);
      offset += 4;
    }
    if (size < 0 || offset + size > bytes.byteLength) break;
    if (tagId === 67 && size > 0) {
      const paragraph = decodeHwpParagraph(bytes.subarray(offset, offset + size));
      if (paragraph) paragraphs.push(paragraph);
    }
    offset += size;
  }
  return paragraphs;
}

async function extractHwp(arrayBuffer: ArrayBuffer, onProgress?: ProgressCallback): Promise<ParsedDocument> {
  onProgress?.(12, 'HWP 컨테이너를 여는 중');
  const [CFB, pakoModule] = await Promise.all([import('cfb'), import('pako')]);
  const pako = pakoModule.default;
  const cfb = CFB.read(new Uint8Array(arrayBuffer), { type: 'array' });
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
  if (passwordEncrypted || distributionDocument) {
    throw new Error('암호화 또는 배포용 HWP는 본문을 해제할 수 없습니다. 편집 가능한 사본으로 다시 시도해 주세요.');
  }

  const sectionIndexes = cfb.FullPaths
    .map((path, index) => ({ path, index }))
    .filter(({ path }) => /\/BodyText\/Section\d+$/i.test(path))
    .sort((a, b) => Number(a.path.match(/Section(\d+)$/i)?.[1] ?? 0) - Number(b.path.match(/Section(\d+)$/i)?.[1] ?? 0));
  if (!sectionIndexes.length) throw new Error('HWP 본문 섹션을 찾지 못했습니다.');

  const sections: string[] = [];
  sectionIndexes.forEach(({ index }, position) => {
    const raw = toUint8Array(cfb.FileIndex[index].content);
    let sectionBytes: Uint8Array;
    try {
      sectionBytes = compressed ? pako.inflateRaw(raw) : raw;
    } catch {
      throw new Error('HWP 본문 압축을 해제하지 못했습니다. 손상되었거나 지원하지 않는 문서일 수 있습니다.');
    }
    sections.push(parseHwpSection(sectionBytes).join('\n'));
    onProgress?.(20 + Math.round(((position + 1) / sectionIndexes.length) * 65), `${position + 1}/${sectionIndexes.length}개 HWP 본문 섹션 분석 중`);
  });

  const text = sections.join('\n\f\n');
  validateExtractedText(text, 'HWP');
  return {
    text,
    format: 'HWP',
    warnings: ['HWP는 문단 텍스트를 기준으로 분석합니다. 글상자·도형 안의 일부 텍스트는 누락될 수 있습니다.'],
  };
}

async function extractHwpx(arrayBuffer: ArrayBuffer, onProgress?: ProgressCallback): Promise<ParsedDocument> {
  onProgress?.(12, 'HWPX 패키지를 여는 중');
  const { default: JSZip } = await import('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(arrayBuffer);
  } catch {
    throw new Error('HWPX 패키지를 열지 못했습니다. 암호화되었거나 손상된 파일일 수 있습니다.');
  }
  const sectionFiles = Object.keys(zip.files)
    .filter((path) => /^Contents\/section\d+\.xml$/i.test(path))
    .sort((a, b) => Number(a.match(/section(\d+)/i)?.[1] ?? 0) - Number(b.match(/section(\d+)/i)?.[1] ?? 0));
  if (!sectionFiles.length) throw new Error('HWPX 본문 XML을 찾지 못했습니다.');

  const sections: string[] = [];
  for (let index = 0; index < sectionFiles.length; index += 1) {
    const xml = await zip.files[sectionFiles[index]].async('text');
    const paragraphs = extractHwpxParagraphs(xml);
    sections.push(paragraphs.join('\n'));
    onProgress?.(20 + Math.round(((index + 1) / sectionFiles.length) * 65), `${index + 1}/${sectionFiles.length}개 HWPX 본문 섹션 분석 중`);
  }

  const text = sections.join('\n\f\n');
  validateExtractedText(text, 'HWPX');
  return { text, format: 'HWPX', warnings: [] };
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

function extractHwpxParagraphs(xml: string): string[] {
  if (typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.querySelector('parsererror')) throw new Error('HWPX 본문 XML을 해석하지 못했습니다.');
    return Array.from(document.getElementsByTagNameNS('*', 'p')).map((paragraph) => {
      const fragments = Array.from(paragraph.getElementsByTagNameNS('*', 't')).map((node) => node.textContent ?? '');
      return fragments.join('');
    });
  }

  return Array.from(xml.matchAll(/<(?:[\w-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?p>/gi)).map((paragraphMatch) => {
    const fragments = Array.from(paragraphMatch[1].matchAll(/<(?:[\w-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?t>/gi));
    return fragments.map((fragment) => decodeXmlEntities(fragment[1].replace(/<[^>]+>/g, ''))).join('');
  });
}

export async function extractDocument(file: File, onProgress?: ProgressCallback): Promise<ParsedDocument> {
  const extension = validateFile(file);
  onProgress?.(4, '파일을 안전하게 읽는 중');
  const arrayBuffer = await file.arrayBuffer();
  if (extension === 'pdf') return extractPdf(arrayBuffer, onProgress);
  if (extension === 'hwp') return extractHwp(arrayBuffer, onProgress);
  return extractHwpx(arrayBuffer, onProgress);
}
