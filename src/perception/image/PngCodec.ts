import * as zlib from 'node:zlib';

/** Minimal dependency-free PNG decoder/encoder (8-bit greyscale/RGB/RGBA/palette, non-interlaced). */

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major. */
  data: Buffer;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isPng(buf: Buffer): boolean {
  return buf.length > 24 && buf.subarray(0, 8).equals(SIGNATURE);
}

/** Reads width/height from the IHDR chunk without decoding pixels. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (!isPng(buf)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function decodePng(buf: Buffer): RgbaImage {
  if (!isPng(buf)) throw new Error('Not a PNG image');
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idat: Buffer[] = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') transparency = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (![1, 2, 4, 8, 16].includes(bitDepth)) throw new Error(`Unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new Error('Interlaced PNGs are not supported');
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const bpp = Math.max(1, (channels * bitDepth) >> 3); // bytes per complete pixel, for filtering
  const packed = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = packed.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      switch (filter) {
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
      }
      out[x] = v & 0xff;
    }
    prev = out;
  }

  // Unpack to one byte per sample (sub-byte depths scaled to 0..255 except palette indices; 16-bit -> high byte).
  const pixels = Buffer.alloc(width * height * channels);
  const maxVal = (1 << Math.min(bitDepth, 8)) - 1;
  for (let y = 0; y < height; y++) {
    const row = packed.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < width * channels; i++) {
      let v: number;
      if (bitDepth === 8) v = row[i];
      else if (bitDepth === 16) v = row[i * 2];
      else {
        const bit = i * bitDepth;
        v = (row[bit >> 3] >> (8 - bitDepth - (bit & 7))) & maxVal;
        if (colorType !== 3) v = Math.round((v * 255) / maxVal);
      }
      pixels[y * width * channels + i] = v;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    const s = i * channels;
    switch (colorType) {
      case 0: rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[s]; rgba[j + 3] = 255; break;
      case 4: rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[s]; rgba[j + 3] = pixels[s + 1]; break;
      case 2: rgba[j] = pixels[s]; rgba[j + 1] = pixels[s + 1]; rgba[j + 2] = pixels[s + 2]; rgba[j + 3] = 255; break;
      case 6: pixels.copy(rgba, j, s, s + 4); break;
      case 3: {
        const idx = pixels[s];
        if (!palette) throw new Error('Palette PNG without PLTE chunk');
        rgba[j] = palette[idx * 3]; rgba[j + 1] = palette[idx * 3 + 1]; rgba[j + 2] = palette[idx * 3 + 2];
        rgba[j + 3] = transparency && idx < transparency.length ? transparency[idx] : 255;
        break;
      }
    }
  }
  return { width, height, data: rgba };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encodes an RGBA image as an RGB PNG (alpha dropped; screenshots are opaque). */
export function encodePng(img: RgbaImage): Buffer {
  const stride = img.width * 3;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const d = y * (stride + 1) + 1 + x * 3;
      raw[d] = img.data[s]; raw[d + 1] = img.data[s + 1]; raw[d + 2] = img.data[s + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Area-averaging downscale (good quality for text-heavy screenshots). */
export function resizeRgba(img: RgbaImage, width: number, height: number): RgbaImage {
  if (width === img.width && height === img.height) return img;
  const out = Buffer.alloc(width * height * 4);
  const fx = img.width / width, fy = img.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) * fy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) * fx)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const s = (yy * img.width + xx) * 4;
          r += img.data[s]; g += img.data[s + 1]; b += img.data[s + 2]; a += img.data[s + 3]; n++;
        }
      }
      const d = (y * width + x) * 4;
      out[d] = r / n; out[d + 1] = g / n; out[d + 2] = b / n; out[d + 3] = a / n;
    }
  }
  return { width, height, data: out };
}
