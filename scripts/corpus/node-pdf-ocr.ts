import { createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
import { createWorker, type Worker } from 'tesseract.js';
import type { ParsedDocument } from '../../lib/parsers.ts';

const DEFAULT_MAX_OCR_PAGES = 40;
const SPARSE_PAGE_CHARACTERS = 36;
const MAX_TEXT_LENGTH = 8_000_000;

export interface NodePdfOcrOptions {
  maxPages?: number;
  maxImageSide?: number;
  cachePath?: string;
  onProgress?: (message: string) => void;
}

function installCanvasGlobals(): void {
  const target = globalThis as unknown as Record<string, unknown>;
  target.DOMMatrix ??= DOMMatrix;
  target.ImageData ??= ImageData;
  target.Path2D ??= Path2D;
}

function normalizeText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{3,}/g, '  ')
    .slice(0, MAX_TEXT_LENGTH);
}

function compactLength(value: string): number {
  return value.replace(/\s/g, '').length;
}

function uniqueAppend(base: string, addition: string): string {
  const clean = addition.replace(/\s+/g, ' ').trim();
  if (clean.length < 20) return base;
  const fingerprint = clean.slice(0, 100).toLocaleLowerCase('ko-KR');
  if (base.replace(/\s+/g, ' ').toLocaleLowerCase('ko-KR').includes(fingerprint)) return base;
  return `${base.trim()}\n${clean}`.trim();
}

export class NodePdfOcr {
  private workerPromise: Promise<Worker> | null = null;

  constructor(private readonly options: NodePdfOcrOptions = {}) {
    installCanvasGlobals();
  }

  private worker(): Promise<Worker> {
    this.workerPromise ??= createWorker(['kor', 'eng'], 1, {
      cachePath: this.options.cachePath,
      logger: (message) => {
        if (message.status === 'loading language traineddata') {
          this.options.onProgress?.(`한국어·영어 OCR 모델 준비 ${Math.round(message.progress * 100)}%`);
        }
      },
    });
    return this.workerPromise;
  }

  async extract(bytes: Uint8Array, documentLabel: string): Promise<ParsedDocument> {
    installCanvasGlobals();
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({ data: Uint8Array.from(bytes), useSystemFonts: true });
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    const sparsePages: number[] = [];
    let nativeCharacters = 0;
    try {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const pageText = normalizeText(content.items
          .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : ''))
          .join(''));
        pages.push(pageText);
        nativeCharacters += compactLength(pageText);
        if (compactLength(pageText) < SPARSE_PAGE_CHARACTERS) sparsePages.push(pageNumber);
      }

      const maxPages = Math.max(1, Math.min(100, this.options.maxPages ?? DEFAULT_MAX_OCR_PAGES));
      const targets = sparsePages.slice(0, maxPages);
      const worker = await this.worker();
      let ocrCharacters = 0;
      let ocrConfidenceTotal = 0;
      let ocrPages = 0;
      for (let index = 0; index < targets.length; index += 1) {
        const pageNumber = targets[index];
        this.options.onProgress?.(`${documentLabel} · ${index + 1}/${targets.length}쪽 OCR`);
        const page = await pdf.getPage(pageNumber);
        const initialViewport = page.getViewport({ scale: 1 });
        const maxImageSide = Math.max(1200, Math.min(3200, this.options.maxImageSide ?? 2400));
        const scale = Math.min(2.4, maxImageSide / Math.max(initialViewport.width, initialViewport.height));
        const viewport = page.getViewport({ scale: Math.max(1.5, scale) });
        const canvas = createCanvas(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
        const image = await canvas.encode('png');
        const result = await worker.recognize(image, { rotateAuto: true });
        const recognized = normalizeText(result.data.text);
        if (compactLength(recognized) < 20) continue;
        pages[pageNumber - 1] = uniqueAppend(pages[pageNumber - 1], recognized);
        ocrCharacters += compactLength(recognized);
        ocrConfidenceTotal += Math.max(0, Math.min(100, Math.round(result.data.confidence)));
        ocrPages += 1;
      }

      const text = normalizeText(pages.join('\n\f\n'));
      if (compactLength(text) < 40) throw new Error('Node OCR에서도 분석 가능한 텍스트를 찾지 못했습니다.');
      const averageConfidence = ocrPages ? Math.round(ocrConfidenceTotal / ocrPages) : 0;
      const nativeCoverage = pdf.numPages ? (pdf.numPages - sparsePages.length) / pdf.numPages : 0;
      const extractionStrength = Math.max(35, Math.min(98, Math.round(nativeCoverage * 96 + (1 - nativeCoverage) * (averageConfidence || 45))));
      const warnings: string[] = [];
      if (sparsePages.length > maxPages) warnings.push(`텍스트가 부족한 ${sparsePages.length}쪽 중 ${maxPages}쪽까지 Node OCR했습니다.`);
      return {
        text,
        format: 'PDF',
        pages: pdf.numPages,
        warnings,
        extraction: {
          method: nativeCharacters ? 'hybrid' : 'ocr',
          nativeCharacters,
          ocrCharacters,
          ocrPages,
          sparsePages: sparsePages.length,
          embeddedImagesAnalyzed: 0,
          structuredControls: 0,
          extractionStrength,
        },
      };
    } finally {
      await pdf.destroy();
    }
  }

  async terminate(): Promise<void> {
    if (!this.workerPromise) return;
    const worker = await this.workerPromise;
    await worker.terminate();
    this.workerPromise = null;
  }
}
