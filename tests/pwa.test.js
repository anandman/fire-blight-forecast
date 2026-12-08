import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const html = read('index.html').toString();

// Width and height from a PNG's IHDR chunk.
const pngSize = (buf) => {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};
// Colour type 2 is RGB with no alpha channel: nothing see-through for the phone to fill in black.
const pngOpaque = (buf) => buf[25] === 2;
const href = (rel) => {
  const m = html.match(new RegExp(`<link rel="${rel}"[^>]*href="([^"]+)"`));
  assert.ok(m, `index.html has <link rel="${rel}">`);
  return m[1];
};

test('index.html links a manifest that names the app and opens it standalone', () => {
  const m = JSON.parse(read(href('manifest')).toString());
  assert.equal(m.name, 'Fire Blight Forecast');
  assert.ok(m.short_name.length <= 12, 'short name fits under a home-screen icon');
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
});

test('every manifest icon exists, is the size it claims, and has no see-through pixels', () => {
  const m = JSON.parse(read('manifest.webmanifest').toString());
  const purposes = m.icons.map((i) => `${i.sizes} ${i.purpose}`).sort();
  assert.deepEqual(purposes, ['192x192 any', '512x512 any', '512x512 maskable']);
  for (const icon of m.icons) {
    assert.ok(!icon.src.startsWith('/'), `${icon.src} is relative, so the site works under any path`);
    const buf = read(icon.src);
    assert.equal(pngSize(buf).join('x'), icon.sizes, icon.src);
    assert.ok(pngOpaque(buf), `${icon.src} is opaque`);
    assert.equal(icon.type, 'image/png');
  }
});

test('index.html links a 180px opaque apple-touch-icon and an SVG tab icon', () => {
  const touch = read(href('apple-touch-icon'));
  assert.deepEqual(pngSize(touch), [180, 180]);
  assert.ok(pngOpaque(touch), 'iPhone icons must be opaque');
  const tab = href('icon');
  assert.ok(tab.endsWith('.svg') && existsSync(new URL(tab, root)), tab);
  assert.match(read(tab).toString(), /<ellipse[\s\S]*<circle/, 'the tab icon is the five-petal blossom');
});

test('the browser bar colour follows light and dark', () => {
  assert.match(html, /<meta name="theme-color" content="#ffffff" media="\(prefers-color-scheme: light\)">/);
  assert.match(html, /<meta name="theme-color" content="#161412" media="\(prefers-color-scheme: dark\)">/);
});
