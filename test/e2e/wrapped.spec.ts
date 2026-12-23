import { expect, test, type Ext } from './harness';

/** Text without spaces (Chinese, long addresses) that wraps over several lines: every line has its own place on the page. */

const hook = (ext: Ext, fn: string, ...args: unknown[]) =>
  ext.hooks().then((p) => p.evaluate(([f, a]) => (globalThis as any).__lcPreviewTest[f as string](...(a as unknown[])), [fn, args] as const)) as Promise<any>;

const ZH = '机器学习是人工智能的一个分支它研究计算机如何从数据中学习秘密号码并且改进自己的表现';
const MAIL = 'averyveryverylongname.surname@exampledomain.com';

test('text that wraps without spaces is copied whole, and hiding a line hides its text', async ({ ext }) => {
  const { page, tabId } = await ext.open('wrapped.html');
  /** Where each line of an element is, in page pixels. */
  const lines = (id: string) =>
    page.evaluate((i) => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById(i)!);
      return [...r.getClientRects()].map((b) => ({ x: b.x, y: b.y, width: b.width, height: b.height }));
    }, id);
  const zh = await lines('zh');
  const mail = await lines('mail');
  expect(zh.length).toBeGreaterThan(2);
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);

  // Copied text is unchanged: no spaces or line breaks added inside.
  const all = (await hook(ext, 'text', cap.id)).plain as string;
  expect(all).toContain(ZH);
  expect(all).toContain(MAIL);
  expect((await hook(ext, 'text', cap.id)).md).toContain(ZH);

  // Find private info covers every line of the address.
  const found = ((await hook(ext, 'findSensitive', cap.id)) as any[]).filter((f) => f.kind === 'email');
  expect(found.map((f) => f.text)).toContain(MAIL);
  for (const l of mail.slice(1, -1)) {
    expect(
      found.some((f) => f.rect.x <= l.x + 1 && f.rect.y <= l.y + 1 && f.rect.x + f.rect.width >= l.x + l.width - 1 && f.rect.y + f.rect.height >= l.y + l.height - 1),
      `the line at ${l.y} is covered`,
    ).toBe(true);
  }

  // Hiding the second line removes exactly that line from the text.
  const second = zh[1];
  await hook(ext, 'setEdits', cap.id, { v: 1, items: [{ id: 'r1', kind: 'redact', mode: 'box', color: '#000000', r: { x: 0, y: second.y + 4, width: 400, height: second.height - 8 } }], beautify: null, rotate: 0, scale: 1 });
  const hidden = (await hook(ext, 'text', cap.id)).plain as string;
  expect(hidden).not.toContain(ZH);
  expect(hidden).toContain(ZH.slice(0, 5));
  expect(hidden).toContain(ZH.slice(-3));
  expect(hidden.replace(/\s/g, '')).not.toContain(ZH.slice(16, 28));
});
