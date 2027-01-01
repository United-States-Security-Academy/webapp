import JSZip from 'jszip';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDocx, heading1, paragraph } from './fixtures/docx-builder';

// Stands in for the real converter, to prove an oversized file never reaches it.
const convert = vi.hoisted(() => vi.fn(async () => ({ value: '', messages: [] })));
vi.mock('mammoth', () => ({ default: { convertToHtml: convert, images: { imgElement: () => null } } }));

const { parseStructuredModule } = await import('@/features/structured-courses/parse-structured-module');
const { parseAssessmentDocx } = await import('@/features/assessments/parse-assessment-docx');

const noUploads = async () => 'unused';
const MEGABYTE = 1024 * 1024;

async function buildDocxWith(path: string, sizeInMegabytes: number): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await buildDocx([heading1('Module'), paragraph('Text')]));
  zip.file(path, Buffer.alloc(sizeInMegabytes * MEGABYTE, 'a'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const PARSERS: [string, (bytes: Buffer) => Promise<{ errors: string[] }>][] = [
  ['structured module upload', (bytes) => parseStructuredModule('file.docx', bytes, noUploads)],
  ['exam question import', (bytes) => parseAssessmentDocx('file.docx', bytes)],
];

// Building the oversized files is the slow part, so it is done once, with its own time limit.
let hugeText: Buffer;
let hugePictures: Buffer;
beforeAll(async () => {
  hugeText = await buildDocxWith('word/document.xml', 30);
  hugePictures = await buildDocxWith('word/media/image2.png', 110);
}, 60_000);

beforeEach(() => convert.mockClear());

describe.each(PARSERS)('%s', (_name, parse) => {
  it('opens an ordinary Word file', async () => {
    await parse(await buildDocx([heading1('Module'), paragraph('Text')]));
    expect(convert).toHaveBeenCalledOnce();
  });

  it.each([
    ['text', () => hugeText],
    ['pictures', () => hugePictures],
  ])('refuses a small file whose %s unpack to a huge size', async (_what, getBytes) => {
    const bytes = getBytes();
    expect(bytes.length).toBeLessThan(MEGABYTE);
    const result = await parse(bytes);
    expect(result.errors[0]).toMatch(/too large when opened/);
    expect(convert).not.toHaveBeenCalled();
  });

  it('measures the real size, not the size the file claims', async () => {
    const bytes = Buffer.from(hugeText);
    // Rewrite every "unpacked size" in the file's index to 10 bytes.
    for (let at = bytes.indexOf('PK\x01\x02', 0, 'latin1'); at !== -1; at = bytes.indexOf('PK\x01\x02', at + 4, 'latin1')) bytes.writeUInt32LE(10, at + 24);
    const result = await parse(bytes);
    expect(result.errors[0]).toMatch(/too large when opened/);
    expect(convert).not.toHaveBeenCalled();
  });

  it('refuses a damaged file', async () => {
    const bytes = await buildDocx([paragraph('Text')]);
    const result = await parse(bytes.subarray(0, bytes.length - 40));
    expect(result.errors[0]).toMatch(/could not be read/);
    expect(convert).not.toHaveBeenCalled();
  });
});
