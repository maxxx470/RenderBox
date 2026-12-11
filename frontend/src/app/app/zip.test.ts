// The download of several images: a ZIP any computer opens.
import { describe, it, expect } from 'vitest';
import { crc32, zipFiles } from './zip';

const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text));

describe('zipFiles', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
  });

  it('lists every file where its directory says it is, accents kept', async () => {
    const files = [
      { name: '1 - Jour.jpg', data: bytes('jour') },
      { name: '2 - Détail.png', data: bytes('un détail') },
    ];
    const zip = new Uint8Array(await zipFiles(files).arrayBuffer());
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    let at = view.getUint32(end + 16, true);
    for (const file of files) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      expect(view.getUint32(at + 16, true)).toBe(crc32(file.data));
      const size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      const start = local + 30 + nameLength;
      expect(new TextDecoder().decode(zip.slice(local + 30, start))).toBe(file.name);
      expect(zip.slice(start, start + size)).toEqual(file.data);
      at += 46 + nameLength;
    }
    expect(at).toBe(end);
  });
});
