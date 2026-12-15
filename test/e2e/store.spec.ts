import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from './harness';

/**
 * Chrome Web Store images (run with STORE=1 after `pnpm docs:screenshots`):
 * five 1280×800 screenshots with a caption, a 440×280 small promo tile and a
 * 1400×560 marquee, all built from the website screenshots in docs/images.
 * With STORE_LANG=<code> (after `DOCS=1 DOCS_LANG=<code>` of the docs spec) the captions and screens are in
 * that language, from store/listings/captions.json, and the images go to store/images/<code>.
 */
const LANG = process.env.STORE_LANG ?? 'en';
const DOCS = process.env.STORE_LANG
  ? resolve(import.meta.dirname, '../../.output/store-shots', LANG)
  : resolve(import.meta.dirname, '../../docs/images');
const OUT = process.env.STORE_LANG ? resolve(import.meta.dirname, '../../store/images', LANG) : resolve(import.meta.dirname, '../../store/images');
const CAPTIONS = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../store/listings/captions.json'), 'utf8'));
const C: { slides: [string, string][]; tile: string; marquee: string } = CAPTIONS[LANG];
const ICON = resolve(import.meta.dirname, '../../docs/images/icon-128.png');
const RTL = LANG === 'ar';
const HTML = `<!doctype html><html lang="${LANG}" dir="${RTL ? 'rtl' : 'ltr'}">`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
test.skip(!process.env.STORE, 'set STORE=1 to write the Chrome Web Store images');
test.setTimeout(120_000);

const img = (name: string) => `data:image/png;base64,${readFileSync(name === 'icon-128.png' ? ICON : join(DOCS, name)).toString('base64')}`;

const BASE = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #141b26;
    background: linear-gradient(160deg, #fff4e3 0%, #faf8f5 55%, #ffefd9 100%); }
  .shot { border-radius: 12px; box-shadow: 0 2px 6px rgba(20, 30, 45, .10), 0 24px 60px rgba(20, 30, 45, .22); display: block; }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 700; }
`;

/** A store screenshot: caption on top, the product screenshot below. */
function slide(title: string, sub: string, body: string) {
  return `${HTML}<head><style>${BASE}
    .top { padding: 44px 64px 0; display: flex; justify-content: space-between; align-items: flex-start; gap: 32px; }
    h1 { font-size: 40px; line-height: 1.15; letter-spacing: -.02em; }
    p { font-size: 20px; color: #586273; margin-top: 10px; }
    .brand { font-size: 22px; flex: none; margin-top: 6px; }
    .stage { position: absolute; left: 64px; right: 64px; top: 196px; bottom: 0; display: flex; justify-content: center; align-items: flex-start; }
  </style></head><body>
    <div class="top"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div><div class="brand"><img src="${img('icon-128.png')}" width="36" height="36">Hushshot</div></div>
    <div class="stage">${body}</div>
  </body></html>`;
}

test('write Chrome Web Store images', async ({ ext }) => {
  mkdirSync(OUT, { recursive: true });
  const page = await ext.context.newPage();
  const render = async (name: string, html: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.setContent(html);
    await page.waitForTimeout(300);
    writeFileSync(join(OUT, name), await page.screenshot());
  };

  const wide = (name: string) => `<img class="shot" src="${img(name)}" style="width: 1152px; height: auto; border-radius: 12px 12px 0 0">`;

  const [s1, s2, s3, s4, s5] = C.slides;
  await render('1-full-page.png', slide(...s1, wide('result.png')), 1280, 800);
  await render('2-record.png', slide(...s2, wide('record-wide.png')), 1280, 800);
  await render('3-annotate.png', slide(...s3, wide('annotate.png')), 1280, 800);
  await render('4-copy-text.png', slide(...s4, wide('select-text.png')), 1280, 800);
  await render(
    '5-popup.png',
    slide(
      ...s5,
      `<div style="position: relative; width: 1152px">
         <img class="shot" src="${img('demo-page.png')}" style="width: 1152px; height: auto; border-radius: 12px 12px 0 0; filter: saturate(.9)">
         <img class="shot" src="${img('popup.png')}" style="position: absolute; right: 36px; top: 24px; width: 340px; height: auto">
       </div>`,
    ),
    1280,
    800,
  );

  const tile = (w: number, h: number, icon: number, name: number, tag: number, extra = '') => `${HTML}<head><style>${BASE}
    body { background: radial-gradient(120% 140% at 20% 10%, #3a2610 0%, #1a1006 70%); color: #fff; display: flex; align-items: center; justify-content: center; }
    .brand { font-size: ${name}px; letter-spacing: -.02em; gap: ${Math.round(icon / 3)}px; }
    .brand img { filter: drop-shadow(0 ${Math.round(icon / 10)}px ${Math.round(icon / 4)}px rgba(0, 0, 0, .45)); }
    p { font-size: ${tag}px; color: #ffc24a; margin-top: ${Math.round(tag * 0.6)}px; }
  </style></head><body><div>
    <div class="brand"><img src="${img('icon-128.png')}" width="${icon}" height="${icon}">Hushshot</div>
    <p>${esc(C.tile)}</p>${extra}
  </div></body></html>`;
  await render('promo-small-440x280.png', tile(440, 280, 64, 44, 20), 440, 280);
  await render(
    'promo-marquee-1400x560.png',
    tile(1400, 560, 120, 96, 38, `<p style="font-size: 26px; color: #fff; opacity: .82">${esc(C.marquee)}</p>`),
    1400,
    560,
  );
});
