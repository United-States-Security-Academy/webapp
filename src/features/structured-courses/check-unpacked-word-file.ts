import { inflateRawSync } from 'node:zlib';

// A .docx is a zip archive, and a tiny one can be built to unpack to gigabytes and take the server
// down. Real files stay far below these: a 300-page document is a few MB of text.
const MAX_TEXT_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

const TOO_LARGE_MESSAGE = 'This file is too large when opened. Remove some content or pictures, or split it into smaller files, and upload again.';
const UNREADABLE_MESSAGE = 'This file could not be read as a Word document. Open it in Word, save it again as .docx, and upload it again.';

const END_OF_INDEX = Buffer.from('PK\x05\x06', 'latin1');
const INDEX_ENTRY_SIGNATURE = 0x02014b50;
const FILE_SIGNATURE = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

// Unpacks each file in the archive with a hard stop at the limit, because the sizes an archive
// claims can be false. Anything unusual (64-bit archives, overlapping files, other compression) is
// refused rather than skipped, so the Word converter never opens something this couldn't measure.
function measure(bytes: Buffer): 'ok' | 'tooLarge' {
  const end = bytes.lastIndexOf(END_OF_INDEX);
  if (end === -1) throw new Error('No zip index');
  const indexSize = bytes.readUInt32LE(end + 12);
  const indexOffset = bytes.readUInt32LE(end + 16);
  if (indexOffset + indexSize !== end) throw new Error('Unexpected zip layout');
  for (const fieldOffset of [4, 6, 8, 10]) if (bytes.readUInt16LE(end + fieldOffset) === 0xffff) throw new Error('64-bit zip');

  let packedTotal = 0;
  let textTotal = 0;
  let total = 0;
  let position = indexOffset;
  while (position < end) {
    if (bytes.readUInt32LE(position) !== INDEX_ENTRY_SIGNATURE) throw new Error('Damaged zip index');
    const method = bytes.readUInt16LE(position + 10);
    const packedSize = bytes.readUInt32LE(position + 20);
    const nameLength = bytes.readUInt16LE(position + 28);
    const fileOffset = bytes.readUInt32LE(position + 42);
    const name = bytes.toString('utf8', position + 46, position + 46 + nameLength);
    position += 46 + nameLength + bytes.readUInt16LE(position + 30) + bytes.readUInt16LE(position + 32);

    packedTotal += packedSize;
    if (packedTotal > bytes.length || bytes.readUInt32LE(fileOffset) !== FILE_SIGNATURE) throw new Error('Damaged zip');
    const dataStart = fileOffset + 30 + bytes.readUInt16LE(fileOffset + 26) + bytes.readUInt16LE(fileOffset + 28);

    const isPicture = name.startsWith('word/media/');
    const remaining = isPicture ? MAX_TOTAL_BYTES - total : Math.min(MAX_TEXT_BYTES - textTotal, MAX_TOTAL_BYTES - total);
    let unpackedSize: number;
    if (method === STORED) {
      unpackedSize = packedSize;
    } else if (method === DEFLATED) {
      try {
        unpackedSize = inflateRawSync(bytes.subarray(dataStart, dataStart + packedSize), { maxOutputLength: remaining + 1 }).length;
      } catch (error) {
        if (error instanceof RangeError) return 'tooLarge';
        throw error;
      }
    } else {
      throw new Error('Unsupported compression');
    }
    if (unpackedSize > remaining) return 'tooLarge';
    total += unpackedSize;
    if (!isPicture) textTotal += unpackedSize;
  }
  return 'ok';
}

// Returns what to tell the instructor, or null when the file is safe to open.
export function checkUnpackedWordFile(bytes: Buffer): string | null {
  try {
    return measure(bytes) === 'tooLarge' ? TOO_LARGE_MESSAGE : null;
  } catch {
    return UNREADABLE_MESSAGE;
  }
}
