// Renders assets/icon*.svg to the PNG sizes Chrome uses (public/icons). Run: node scripts/make-icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (f) => readFileSync(resolve(root, 'assets', f), 'utf8');
// 16 and 32 px use pixel-aligned variants; fine lines blur at those sizes.
const sources = { 16: read('icon-small.svg'), 32: read('icon-32.svg'), 48: read('icon.svg'), 128: read('icon.svg') };
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const [size, svg] of Object.entries(sources)) {
  // Draw on a canvas rather than screenshotting a page, so the window size can't affect the result.
  const b64 = await page.evaluate(
    async ([text, px]) => {
      const img = new Image();
      img.src = `data:image/svg+xml;base64,${btoa(text)}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = px;
      c.getContext('2d').drawImage(img, 0, 0, px, px);
      return c.toDataURL('image/png').split(',')[1];
    },
    [svg, Number(size)],
  );
  writeFileSync(resolve(root, `public/icons/icon-${size}.png`), Buffer.from(b64, 'base64'));
}
await browser.close();
console.log('icons written to public/icons');
