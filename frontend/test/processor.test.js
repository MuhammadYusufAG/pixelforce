import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputNameFor, sniff, targetSize } from '../src/services/processor.js';

test('resize fits inside the box and does not enlarge unless allowed', () => {
  assert.deepEqual(targetSize(4000, 3000, null), { width: 4000, height: 3000 });
  assert.deepEqual(targetSize(4000, 3000, { width: 800, height: null, enlarge: false }), { width: 800, height: 600 });
  assert.deepEqual(targetSize(4000, 3000, { width: 800, height: 800, enlarge: false }), { width: 800, height: 600 });
  assert.deepEqual(targetSize(400, 300, { width: 800, height: null, enlarge: false }), { width: 400, height: 300 });
  assert.deepEqual(targetSize(400, 300, { width: 800, height: null, enlarge: true }), { width: 800, height: 600 });
});

test('output names are unique, safe and use the chosen extension', () => {
  const taken = new Set();
  assert.equal(outputNameFor('photo.jpg', taken), 'photo.webp');
  assert.equal(outputNameFor('Photo.PNG', taken), 'Photo (2).webp');
  assert.equal(outputNameFor('a.webp.png', taken), 'a.webp');
  assert.equal(outputNameFor('bad:name?.svg', taken), 'bad_name_.webp');
  assert.equal(outputNameFor('.png', taken), 'image.webp');
  assert.equal(outputNameFor('logo.webp', taken, 'svg'), 'logo.svg');
  assert.equal(outputNameFor('logo.webp', taken, 'svg'), 'logo (2).svg');
  assert.equal(outputNameFor('anim.gif.png', taken, 'gif'), 'anim.gif');
});

test('file contents are checked, not just the extension', () => {
  assert.equal(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'x.jpg'), 'jpeg');
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  assert.equal(sniff(new Uint8Array([...png, ...new TextEncoder().encode('IHDR....IDAT')]), 'x.png'), 'png');
  assert.throws(() => sniff(new Uint8Array([...png, ...new TextEncoder().encode('IHDRacTL..IDAT')]), 'x.png'), /animasi/);
  assert.equal(sniff(new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg'), 'svg');
  const riff = (chunk, flags = 0) => new Uint8Array([...new TextEncoder().encode('RIFF'), 0, 0, 0, 0, ...new TextEncoder().encode('WEBP' + chunk), 10, 0, 0, 0, flags, 0, 0, 0]);
  assert.equal(sniff(riff('VP8 '), 'x.webp'), 'webp');
  assert.equal(sniff(riff('VP8X', 0x10), 'x.webp'), 'webp');
  assert.throws(() => sniff(riff('VP8X', 0x02), 'x.webp'), /animasi/);
  assert.throws(() => sniff(new TextEncoder().encode('GIF89a'), 'x.png'), /JPEG, PNG, WebP, atau SVG/);
  assert.throws(() => sniff(new TextEncoder().encode('<svg></svg>'), 'x.png'), /JPEG, PNG, WebP, atau SVG/);
});
