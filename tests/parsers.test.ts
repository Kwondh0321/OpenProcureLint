import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import * as CFB from 'cfb';
import { extractDocument, parserLimits, parserTesting, type DocumentFile } from '@/lib/parsers';

function asDocumentFile(name: string, bytes: Uint8Array): DocumentFile {
  return {
    name,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

function makePdf(text: string): Uint8Array {
  const escaped = text.replace(/([\\()])/g, '\\$1');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${escaped.length + 35} >>\nstream\nBT /F1 12 Tf 72 720 Td (${escaped}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let source = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(source.length);
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets.slice(1).map((offset) => `${offset.toString().padStart(10, '0')} 00000 n \n`).join('');
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(source);
}

function makeHwp(text: string): Uint8Array {
  const container = CFB.utils.cfb_new();
  const header = new Uint8Array(256);
  header.set(new TextEncoder().encode('HWP Document File'));
  const payload = new Uint8Array(text.length * 2);
  const payloadView = new DataView(payload.buffer);
  Array.from(text).forEach((character, index) => payloadView.setUint16(index * 2, character.charCodeAt(0), true));
  const record = new Uint8Array(4 + payload.byteLength);
  new DataView(record.buffer).setUint32(0, (payload.byteLength << 20) | 67, true);
  record.set(payload, 4);
  CFB.utils.cfb_add(container, 'FileHeader', header);
  CFB.utils.cfb_add(container, 'BodyText/Section0', record);
  return new Uint8Array(CFB.write(container, { type: 'buffer' }));
}

describe('document parser safety and structure helpers', () => {
  it('validates file magic independently of the extension', () => {
    expect(() => parserTesting.validateMagic(new TextEncoder().encode('%PDF-1.7'), 'pdf')).not.toThrow();
    expect(() => parserTesting.validateMagic(new TextEncoder().encode('not-a-pdf'), 'pdf')).toThrow(/일치하지 않습니다/);
  });

  it('extracts HWPX paragraphs inside nested controls', () => {
    const xml = `<?xml version="1.0"?><hs:sec xmlns:hs="urn:test" xmlns:hp="urn:p"><hp:p><hp:run><hp:t>본문</hp:t></hp:run></hp:p><hp:tbl><hp:p><hp:run><hp:t>표 안의 필수 문구</hp:t></hp:run></hp:p></hp:tbl></hs:sec>`;
    const result = parserTesting.extractHwpxParagraphs(xml);
    expect(result.paragraphs).toContain('표 안의 필수 문구');
    expect(result.controls).toBeGreaterThan(0);
  });

  it('uses bounded limits for hostile or unexpectedly large files', () => {
    expect(parserLimits.maxFileSize).toBeLessThanOrEqual(30 * 1024 * 1024);
    expect(parserLimits.maxPdfPages).toBeLessThanOrEqual(500);
    expect(parserLimits.maxUncompressedSize).toBeLessThanOrEqual(120 * 1024 * 1024);
  });

  it('extracts a native-text PDF end to end', async () => {
    const source = 'VMware vSphere is required and equivalent products are permitted for open competition.';
    const parsed = await extractDocument(asDocumentFile('fixture.pdf', makePdf(source)), { enableOcr: false });
    expect(parsed.format).toBe('PDF');
    expect(parsed.pages).toBe(1);
    expect(parsed.text).toContain('VMware vSphere');
    expect(parsed.extraction.method).toBe('native');
  });

  it('extracts an HWP 5.x body record end to end', async () => {
    const source = '특정 제품 필수 요구사항을 검토하기 위한 충분한 길이의 한글 테스트 본문입니다. 동등제품과 개방형 표준 여부도 함께 확인합니다.';
    const parsed = await extractDocument(asDocumentFile('fixture.hwp', makeHwp(source)), { enableOcr: false });
    expect(parsed.format).toBe('HWP');
    expect(parsed.text).toContain('특정 제품 필수 요구사항');
    expect(parsed.extraction.nativeCharacters).toBeGreaterThan(30);
  });

  it('extracts HWPX nested paragraphs end to end', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/hwp+zip');
    zip.file('Contents/section0.xml', '<?xml version="1.0"?><hs:sec xmlns:hs="urn:test" xmlns:hp="urn:p"><hp:p><hp:run><hp:t>공개 표준과 동등제품 허용 조건을 포함하는 충분한 길이의 테스트 본문입니다.</hp:t></hp:run></hp:p><hp:tbl><hp:p><hp:run><hp:t>표 내부 요구사항입니다.</hp:t></hp:run></hp:p></hp:tbl></hs:sec>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const parsed = await extractDocument(asDocumentFile('fixture.hwpx', bytes), { enableOcr: false });
    expect(parsed.format).toBe('HWPX');
    expect(parsed.text).toContain('표 내부 요구사항');
    expect(parsed.extraction.structuredControls).toBeGreaterThan(0);
  });

  it('honors cancellation before reading untrusted data', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(extractDocument(asDocumentFile('fixture.pdf', makePdf('cancelled document content that is long enough')), {
      enableOcr: false,
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
