/**
 * Marks a photo as made by an image model, in the file itself, the way Google Merchant Center asks: "All images
 * created using generative AI must contain metadata indicating that the image was AI-generated"
 * (https://support.google.com/merchants/answer/6324350). The mark is IPTC's Digital Source Type in an XMP packet
 * (https://cv.iptc.org/newscodes/digitalsourcetype/):
 *
 * - AI_GENERATED (trainedAlgorithmicMedia): the picture was drawn by an image model, like the product photos
 *   `chaos print` has GPT-6-Astra draw, also after a retouch such as a flattened background;
 * - AI_COMPOSITE (compositeSynthetic, "mix or composite of several elements, at least one of which is Generative AI"):
 *   a picture laid together from an AI-made one and something else, like the shop's garment-alone pictures
 *   (public/images/products/*-alone.webp): an AI-made empty garment with the real print on it. Google's page names this
 *   value. The garment-alone pictures of 23 December 2026 carry AI_EDITED instead;
 * - AI_EDITED (compositeWithTrainedAlgorithmicMedia, "edited using Generative AI"): a picture an image model changed,
 *   like a photo whose shirt colour an image model repainted. Google's image search page names it, its Merchant Center
 *   page doesn't (both read 26 December 2026).
 *
 * Only metadata is added: a WebP gets an XMP chunk (and the VP8X header that announces it, when it has none), a JPEG
 * an XMP APP1 segment. The image data is copied byte for byte, so the picture looks exactly as before. Marking a file
 * already marked the same way returns it unchanged; a file with other XMP is refused rather than overwritten.
 *
 * Node built-ins only, so `chaos` (run straight from TypeScript) and the shop's scripts and tests can all use it.
 * `chaos sell` marks the photos it adds. For a photo added another way:
 *
 *   node scripts/chaos-monkeys/lib/ai-photo.ts generated public/images/products/<name>.webp …   drawn by an image model
 *   node scripts/chaos-monkeys/lib/ai-photo.ts edited public/images/products/<name>.webp …      changed by an image model
 *   node scripts/chaos-monkeys/lib/ai-photo.ts composite public/images/products/<name>.webp …   laid together with an AI-made one
 *
 * then `npm run phone-photos` and `npm run feed-photos`, which note the photo's new fingerprint.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const AI_GENERATED = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";
export const AI_EDITED = "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia";
export const AI_COMPOSITE = "http://cv.iptc.org/newscodes/digitalsourcetype/compositeSynthetic";
export type AiSource = typeof AI_GENERATED | typeof AI_EDITED | typeof AI_COMPOSITE;

/** The mark for each kind the command line takes. */
const SOURCES: Readonly<Record<string, AiSource>> = { generated: AI_GENERATED, edited: AI_EDITED, composite: AI_COMPOSITE };

/** Whether a file's Digital Source Type is one of the marks above. */
export const isAiSource = (mark: string | null): mark is AiSource => Object.values<string | null>(SOURCES).includes(mark);

/** The XMP packet that carries the mark. */
export function aiXmp(source: AiSource): string {
  return [
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"',
    `   Iptc4xmpExt:DigitalSourceType="${source}"/>`,
    " </rdf:RDF>",
    "</x:xmpmeta>",
    '<?xpacket end="r"?>',
  ].join("\n");
}

/** The IPTC Digital Source Type a file's XMP gives (any format), or null when it gives none. */
export function digitalSourceType(file: Uint8Array): string | null {
  const text = Buffer.from(file.buffer, file.byteOffset, file.byteLength).toString("latin1");
  const match = /DigitalSourceType(?:="([^"]+)"|>\s*([^<\s]+)\s*<)/.exec(text);
  return match ? match[1] || match[2] : null;
}

const isWebp = (file: Buffer) => file.length >= 12 && file.toString("latin1", 0, 4) === "RIFF" && file.toString("latin1", 8, 12) === "WEBP";
const isJpeg = (file: Buffer) => file.length >= 4 && file[0] === 0xff && file[1] === 0xd8;

/** A file that already carries this mark is returned as it is; one with any other XMP is refused. */
function alreadyMarked(file: Buffer, source: AiSource, hasXmp: boolean): boolean {
  if (!hasXmp) return false;
  if (digitalSourceType(file) === source) return true;
  throw new Error("the photo already has XMP metadata of its own; not overwriting it");
}

type Chunk = { fourcc: string; data: Buffer };

function webpChunks(file: Buffer): Chunk[] {
  const chunks: Chunk[] = [];
  const end = Math.min(file.length, 8 + file.readUInt32LE(4));
  for (let at = 12; at + 8 <= end; ) {
    const size = file.readUInt32LE(at + 4);
    if (at + 8 + size > end) throw new Error("the WebP file is cut short");
    chunks.push({ fourcc: file.toString("latin1", at, at + 4), data: file.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return chunks;
}

function chunkBytes({ fourcc, data }: Chunk): Buffer {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat(data.length & 1 ? [head, data, Buffer.alloc(1)] : [head, data]);
}

const VP8X_ALPHA = 0x10;
const VP8X_XMP = 0x04;

/** The VP8X header a simple (VP8 or VP8L) WebP gets, so it can carry metadata: canvas size and alpha as the image has them. */
function vp8xFor(image: Chunk): Chunk {
  let width: number;
  let height: number;
  let alpha = false;
  if (image.fourcc === "VP8 ") {
    // Key frame header: 3-byte frame tag, start code 9d 01 2a, then 14-bit width and height.
    if (image.data[3] !== 0x9d || image.data[4] !== 0x01 || image.data[5] !== 0x2a) throw new Error("not a VP8 key frame");
    width = image.data.readUInt16LE(6) & 0x3fff;
    height = image.data.readUInt16LE(8) & 0x3fff;
  } else if (image.fourcc === "VP8L") {
    // Signature 0x2f, then width-1 and height-1 in 14 bits each, then the alpha bit.
    if (image.data[0] !== 0x2f) throw new Error("not a VP8L image");
    const bits = image.data.readUInt32LE(1);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
    alpha = ((bits >>> 28) & 1) === 1;
  } else {
    throw new Error(`a WebP starting with ${image.fourcc.trim()} can't be marked`);
  }
  const data = Buffer.alloc(10);
  data[0] = alpha ? VP8X_ALPHA : 0;
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return { fourcc: "VP8X", data };
}

/** The WebP with the mark: VP8X's XMP flag set (VP8X added if missing) and an XMP chunk last, as the format orders it. */
export function markWebp(file: Buffer, source: AiSource): Buffer {
  if (!isWebp(file)) throw new Error("not a WebP file");
  const chunks = webpChunks(file);
  if (alreadyMarked(file, source, chunks.some((chunk) => chunk.fourcc === "XMP "))) return file;
  if (!chunks.length) throw new Error("the WebP file has no image");
  if (chunks[0].fourcc !== "VP8X") chunks.unshift(vp8xFor(chunks[0]));
  const vp8x = { fourcc: "VP8X", data: Buffer.from(chunks[0].data) };
  vp8x.data[0] |= VP8X_XMP;
  const body = Buffer.concat([vp8x, ...chunks.slice(1), { fourcc: "XMP ", data: Buffer.from(aiXmp(source), "utf8") }].map(chunkBytes));
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(4 + body.length, 4);
  head.write("WEBP", 8, "latin1");
  return Buffer.concat([head, body]);
}

const XMP_NAMESPACE = "http://ns.adobe.com/xap/1.0/\0";

/** The JPEG with the mark: an XMP APP1 segment right after SOI (after JFIF's APP0, which must come first). */
export function markJpeg(file: Buffer, source: AiSource): Buffer {
  if (!isJpeg(file)) throw new Error("not a JPEG file");
  let insertAt = 2;
  let hasXmp = false;
  for (let at = 2; at + 4 <= file.length && file[at] === 0xff; ) {
    const marker = file[at + 1];
    if (marker === 0xda || marker === 0xd9) break; // start of scan, or end of image: no more metadata segments
    const size = file.readUInt16BE(at + 2);
    if (marker === 0xe1 && file.toString("latin1", at + 4, at + 4 + XMP_NAMESPACE.length) === XMP_NAMESPACE) hasXmp = true;
    if (marker === 0xe0 && at === 2) insertAt = at + 2 + size;
    at += 2 + size;
  }
  if (alreadyMarked(file, source, hasXmp)) return file;
  const payload = Buffer.concat([Buffer.from(XMP_NAMESPACE, "latin1"), Buffer.from(aiXmp(source), "utf8")]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([file.subarray(0, insertAt), head, payload, file.subarray(insertAt)]);
}

/** The photo with the mark, WebP or JPEG. */
export function markPhoto(file: Buffer, source: AiSource): Buffer {
  if (isWebp(file)) return markWebp(file, source);
  if (isJpeg(file)) return markJpeg(file, source);
  throw new Error("only WebP and JPEG photos can be marked");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, ...files] = process.argv.slice(2);
  const source = Object.hasOwn(SOURCES, kind ?? "") ? SOURCES[kind] : null;
  if (!source || !files.length) {
    console.error("usage: node scripts/chaos-monkeys/lib/ai-photo.ts generated|edited|composite <photo> …");
    process.exit(1);
  }
  for (const file of files) {
    fs.writeFileSync(file, markPhoto(fs.readFileSync(file), source));
    console.log(`marked as ${kind}: ${file}`);
  }
}
