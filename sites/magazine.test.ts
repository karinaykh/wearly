import assert from "node:assert/strict";
import test from "node:test";
import { Image } from "imagescript";
import { placeMagazinePhotos, prepareMagazinePhoto } from "./magazine.ts";

const paper = 0xf2f0edff;
const inks = [0xff00ffff, 0x00ff00ff, 0x00ffffff, 0xff0000ff, 0x0000ffff, 0xffff00ff];
const positions = [
  [18, 52],
  [141, 23],
  [266, 48],
  [193, 184],
  [34, 207],
  [283, 292],
];

test("uses the actual pixels from each photo, including low-contrast fabric, wherever the model placed it", async () => {
  const originals = await Promise.all(
    inks.map(async (_, index) => {
      const source = new Image(47 + index * 4, 54 + index * 6);
      for (let i = 0; i < source.bitmap.length; i += 4) {
        const value = 225 + ((i / 4) % (8 + index));
        source.bitmap.set([value, value - index, value + index, 255], i);
      }
      return { source, photo: await prepareMagazinePhoto(await source.encodePNG(), index) };
    }),
  );

  for (const count of [2, 4, 5, 6]) {
    const sheet = new Image(400, 408).fill(paper);
    const spots = originals.slice(0, count).map(({ source }, index) => {
      const [x, y] = positions[(index + count) % positions.length];
      sheet.composite(new Image(source.width, source.height).fill(inks[index]), { x, y });
      return { x, y };
    });
    sheet.setPixelAt(5, 8, 0x312825ff); // A mark belonging to the designer.
    const result = placeMagazinePhotos(
      sheet,
      originals.slice(0, count).map((entry) => entry.photo),
    );
    for (const [index, { x, y }] of spots.entries()) {
      const { source } = originals[index];
      const pasted = result.clone().crop(x, y, source.width, source.height);
      assert.deepEqual(pasted.bitmap, source.bitmap);
    }
    assert.equal(result.getPixelAt(5, 8), 0x312825ff);
  }
});

test("refuses a missing or repeated photo window", async () => {
  const photo = await prepareMagazinePhoto(await new Image(60, 80).fill(paper).encodePNG(), 0);
  const sheet = new Image(260, 300).fill(paper);
  assert.throws(() => placeMagazinePhotos(sheet, [photo]), /missing/);
  sheet.composite(new Image(60, 80).fill(inks[0]), { x: 30, y: 40 });
  sheet.composite(new Image(8, 8).fill(inks[0]), { x: 190, y: 220 });
  assert.throws(() => placeMagazinePhotos(sheet, [photo]), /Repeated/);
});
