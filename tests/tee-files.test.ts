import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { printWidth, TALLEST_TEE_ART, teePiece } from "../scripts/chaos-monkeys/lib/print-canvas";
import sharp from "sharp";
import { compare, cut, sizedInInches } from "../scripts/trim-tee-files";

/*
 * The 12 x 16 inch files that tees print from (scripts/trim-tee-files.ts), and the width the design tool states for
 * a new tee. Printful prints a tee's front on 12 x 16 inches, 11.5 x 13.8 on XS to M: all of the art must be inside.
 */

/** The art's printed size and place, in inches, when the piece fills the 12 x 16 inch area. */
function printed(fileWidth: number, art: { left: number; top: number; right: number; bottom: number }) {
  const piece = teePiece(fileWidth, art);
  const inch = piece.width / 12;
  return {
    piece,
    width: (art.right - art.left) / inch,
    left: (art.left - piece.left) / inch,
    right: (art.right - piece.left) / inch,
    top: (art.top - piece.top) / inch,
    bottom: (art.bottom - piece.top) / inch,
  };
}

describe("the 12 x 16 inch piece of a tee's file", () => {
  it("is cut at the file's own size, with the art where it was", () => {
    // Deepfake: art 11 in wide, 1 in from the top. 1.5 inches go from each side and 2 from the bottom.
    const { piece, width, top } = printed(4500, { left: 600, top: 300, right: 3900, bottom: 3648 });
    assert.deepEqual(piece, { left: 450, top: 0, width: 3600, height: 4800 });
    assert.deepEqual([width, top], [11, 1]);
  });

  it("starts lower when the art would end below 13.8 inches", () => {
    // Shape Mismatch: its art ends 4262 / 300 = 14.21 in down the file.
    const { piece, bottom } = printed(4500, { left: 917, top: 320, right: 3585, bottom: 4262 });
    assert.deepEqual([piece.width, piece.top], [3600, 122]);
    assert.ok(bottom <= 13.8 && bottom > 13.79, String(bottom));
  });

  it("is larger, with the art's own pixels, when the art is too tall to print at its true size", () => {
    // Sharded: art 5006 px = 16.69 in tall in the file, so it prints at 13.7 / 16.69 = 82%.
    const { piece, width, top, bottom } = printed(4500, { left: 1470, top: 300, right: 3030, bottom: 5306 });
    assert.equal(piece.width * 4, piece.height * 3);
    assert.ok(Math.abs(width - (1560 / 300) * (13.7 / (5006 / 300))) < 0.01, String(width));
    assert.ok(top >= 0 && bottom <= 13.8);
  });
});

describe("the width the design tool states for a new tee", () => {
  it("is the width it prints at, whatever the art's shape: the shop never has to shrink it", () => {
    const tee = { maxWidth: 11, maxHeight: TALLEST_TEE_ART };
    for (let shape = 0.3; shape < 5; shape += 0.01) {
      const art = { width: 5000, height: Math.round(5000 * shape) };
      const inches = printWidth(tee, art);
      // As the renderer draws it: centred on the 15 x 18 inch file, 1 inch down.
      const width = Math.round(inches * 300);
      const height = Math.round((width * art.height) / art.width);
      const left = (4500 - width) / 2;
      const onTee = printed(4500, { left, top: 300, right: left + width, bottom: 300 + height });
      assert.equal(onTee.piece.width, 3600, `art ${shape.toFixed(2)} times as tall as wide is shrunk`);
      assert.ok(Math.abs(onTee.width - inches) < 0.01, `${inches} in stated, ${onTee.width} in printed`);
      assert.ok(onTee.left >= 0.25 && onTee.right <= 11.75 && onTee.top >= 0 && onTee.bottom <= 13.8, shape.toFixed(2));
    }
  });

  it("still keeps to the blank's own width and to 150 pixels an inch", () => {
    assert.equal(printWidth({ maxWidth: 11, maxHeight: TALLEST_TEE_ART }, { width: 5000, height: 5000 }), 11);
    assert.equal(printWidth({ maxWidth: 11, maxHeight: TALLEST_TEE_ART }, { width: 1250, height: 1000 }), 8.3);
    assert.equal(printWidth({ maxWidth: 10, maxHeight: 12 }, { width: 5000, height: 7000 }), 8.5);
  });
});

describe("comparing a copy with its own file, pixel by pixel", () => {
  // A small file, clear but for a 3 x 2 mark; its piece reaches far past it.
  const file = { width: 40, height: 48, rgba: Buffer.alloc(40 * 48 * 4) };
  for (const [x, y] of [[18, 10], [19, 10], [20, 10], [18, 11], [19, 11], [20, 11]]) file.rgba.set([200, 30, 30, 200], (y * 40 + x) * 4);
  const piece = teePiece(40, { left: 18, top: 10, right: 21, bottom: 12 });
  const copy = cut(file, piece);
  const mark = ((10 - piece.top) * piece.width + (19 - piece.left)) * 4;
  const altered = (alpha: number) => {
    const rgba = Buffer.from(copy.rgba);
    rgba[mark + 3] = alpha;
    return { ...copy, rgba };
  };

  it("finds nothing wrong with the piece as cut", () => {
    assert.deepEqual(Array.from(copy.rgba.subarray(mark, mark + 4)), [200, 30, 30, 200]);
    assert.deepEqual(compare(file, copy), []);
  });

  it("finds a single changed pixel, and lets it pass only as a speck cleared on purpose", () => {
    assert.match(compare(file, altered(0)).join(), /differs from its own file in 1 pixels, not 0/);
    assert.deepEqual(compare(file, altered(0), 1), []);
    assert.match(compare(file, altered(255), 1).join(), /aren't clearer/);
  });

  it("is written as a PNG 12 inches wide, its pixels unchanged", async () => {
    const small = { width: 60, height: 80, channels: 4 as const };
    const rgba = Buffer.alloc(60 * 80 * 4, 7);
    const png = sizedInInches(await sharp(rgba, { raw: small }).png().toBuffer(), 60 * 60);
    const { density, icc, hasAlpha } = await sharp(png).metadata();
    assert.deepEqual([density, icc, hasAlpha], [300, undefined, true]);
    assert.ok((await sharp(png).raw().toBuffer()).equals(rgba));
  });

  it("finds a copy of the wrong size", () => {
    assert.match(compare(file, file).join(), /is 40 x 48 px, not 3600 x 4800/);
  });
});
