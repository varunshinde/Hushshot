import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { buildFilename } from '../../lib/export/filename';
import { mp4Supported } from '../../record/caps';
import {
  advancedDefaults,
  BUNDLED_OCR_LANGUAGES,
  DEFAULT_SETTINGS,
  loadSettings,
  sanitizeSettings,
  saveSettings,
  type Settings,
} from '../../lib/settings';
import { tj } from '../../i18n/jsx';
import { LANGS, langInfo, resolveLang, type LangPref } from '../../i18n/langs';
import { onLanguageChange } from '../../i18n/page';
import { t } from '../../i18n/t';
import { qualityLabel } from '../shared/labels';
import { PRIVACY_URL } from '../shared/PrivacyNote';
import { openReportPage, openReviewPage } from '../../lib/review';

type Opt<T> = [T, string][];
type Tab = 'general' | 'shortcuts' | 'advanced' | 'backup';
const TABS: Tab[] = ['general', 'shortcuts', 'advanced', 'backup'];
const tabName = (tab: Tab) => t(`opt.tab.${tab}`);

/** One setting: name and explanation on the left, the control on the right. */
function Row({ name, help, children, id }: { name: string; help?: ComponentChildren; children: ComponentChildren; id?: string }) {
  return (
    <div class="set">
      <div class="set-text">
        <label class="set-name" for={id}>
          {name}
        </label>
        {help && <p class="set-help">{help}</p>}
      </div>
      <div class="set-control">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section class="group">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const RESULT_KEYS: [string, string][] = [
  ['⌘S / Ctrl+S', 'download'],
  ['⌘C / Ctrl+C', 'copy'],
  ['⌘⇧C / Ctrl+Shift+C', 'copyText'],
  ['C', 'crop'],
  ['T', 'text'],
  ['H', 'move'],
  ['+ / −', 'zoom'],
  ['0 · F · 1', 'fit'],
];

/** Command names in Hushshot's language (Chrome's list follows Chrome's own language). */
const commandName = (c: chrome.commands.Command) => {
  const key = `cmd.${c.name}`;
  const name = t(key as 'cmd.capture-full');
  return name === key ? c.description || c.name || '' : name;
};

export function App() {
  const [s, setS] = useState<Settings | null>(null);
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  const [msg, setMsg] = useState('');
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1) as Tab;
    return TABS.includes(h) ? h : 'general';
  });

  useEffect(() => {
    loadSettings().then(setS);
    chrome.commands.getAll().then(setCommands);
    const onHash = () => {
      const h = location.hash.slice(1) as Tab;
      if (TABS.includes(h)) setTab(h);
    };
    window.addEventListener('hashchange', onHash);
    // A new language: reload so every label switches over.
    onLanguageChange(() => location.reload());
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (!s) return null;

  const set = async (patch: Partial<Settings>) => setS(await saveSettings(patch));
  const flash = (text: string) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 3000);
  };
  const sel = <K extends keyof Settings>(key: K, opts: Opt<Settings[K]>, num = false) => (
    <select
      id={key}
      value={String(s[key])}
      onChange={(e) => {
        const v = e.currentTarget.value;
        set({ [key]: num ? Number(v) : v } as Partial<Settings>);
      }}
    >
      {opts.map(([v, l]) => (
        <option key={String(v)} value={String(v)}>
          {l}
        </option>
      ))}
    </select>
  );
  const toggle = (key: keyof Settings) => (
    <input id={key} type="checkbox" role="switch" class="switch" checked={s[key] as boolean} onChange={(e) => set({ [key]: e.currentTarget.checked } as Partial<Settings>)} />
  );
  const number = (key: keyof Settings, min: number, max: number, step = 1) => (
    <input id={key} type="number" min={min} max={max} step={step} value={s[key] as number} onChange={(e) => set({ [key]: Number(e.currentTarget.value) } as Partial<Settings>)} />
  );
  const go = (next: Tab) => {
    setTab(next);
    history.replaceState(null, '', `#${next}`);
  };

  const example = buildFilename(s.filenameTemplate, { title: t('opt.exampleTitle'), date: new Date(), part: 1, total: 1, ext: s.downloadFormat === 'jpeg' ? 'jpg' : s.downloadFormat });

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hushshot-settings.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const importJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      setS(await saveSettings(sanitizeSettings(JSON.parse(await file.text()))));
      flash(t('opt.imported'));
    } catch (e) {
      flash(t('opt.importFailed', { error: (e as Error).message }));
    }
  };

  return (
    <div class="shell">
      <nav class="side" aria-label={t('opt.sections')}>
        <div class="brand">
          <img src="/icons/icon-32.png" width="24" height="24" alt="" />
          <span>Hushshot</span>
        </div>
        {TABS.map((id) => (
          <a key={id} href={`#${id}`} aria-current={tab === id ? 'page' : undefined} onClick={(e) => (e.preventDefault(), go(id))}>
            {tabName(id)}
          </a>
        ))}
        <p class="privacy">
          {t('opt.privacy')}{' '}
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
            {t('privacy.policy')}
          </a>
        </p>
      </nav>

      <main>
        {tab === 'general' && (
          <>
            <h1>{tabName('general')}</h1>
            <Group title={t('group.language')}>
              <Row id="language" name={t('opt.language')} help={t('opt.language.help')}>
                <select id="language" value={s.language} onChange={(e) => set({ language: e.currentTarget.value as LangPref })}>
                  <option value="auto">{t('opt.language.auto', { name: langInfo(resolveLang('auto')).name })}</option>
                  {LANGS.map((l) => (
                    <option key={l.code} value={l.code} lang={l.code} dir={l.dir}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Row>
            </Group>
            <Group title={t('group.capturing')}>
              <Row id="sharp" name={t('opt.sharp')} help={t('opt.sharp.help')}>
                <input
                  id="sharp"
                  type="checkbox"
                  role="switch"
                  class="switch"
                  checked={s.engine !== 'scroll'}
                  onChange={(e) => set({ engine: e.currentTarget.checked ? 'auto' : 'scroll' })}
                />
              </Row>
              <Row id="quality" name={t('opt.quality')} help={s.engine !== 'scroll' ? t('opt.quality.help') : t('opt.quality.helpOff')}>
                {sel('quality', ([1, 2, 3, 4] as const).map((q) => [q, qualityLabel(q)]), true)}
              </Row>
              <Row id="toolbarClick" name={t('opt.toolbarClick')}>
                {sel('toolbarClick', [
                  ['menu', t('opt.toolbarClick.menu')],
                  ['capture', t('opt.toolbarClick.capture')],
                ])}
              </Row>
            </Group>

            <Group title={t('group.cleanpages')}>
              <Row id="hideCookieBanners" name={t('opt.hideCookieBanners')} help={t('opt.hideCookieBanners.help')}>
                {toggle('hideCookieBanners')}
              </Row>
              <Row id="hideChatWidgets" name={t('opt.hideChatWidgets')}>
                {toggle('hideChatWidgets')}
              </Row>
              <Row id="stickyMode" name={t('opt.stickyMode')} help={t('opt.stickyMode.help')}>
                {sel('stickyMode', [
                  ['once', t('opt.stickyMode.once')],
                  ['hide', t('opt.stickyMode.hide')],
                  ['asis', t('opt.stickyMode.asis')],
                ])}
              </Row>
            </Group>

            <Group title={t('group.saving')}>
              <Row id="downloadFormat" name={t('opt.downloadFormat')} help={t('opt.downloadFormat.help')}>
                {sel('downloadFormat', [
                  ['png', t('opt.downloadFormat.png')],
                  ['pdf', t('opt.downloadFormat.pdf')],
                  ['jpeg', t('opt.downloadFormat.jpeg')],
                  ['webp', t('opt.downloadFormat.webp')],
                ])}
              </Row>
              <Row id="pdfPageSize" name={t('opt.pdfPaper')} help={t('opt.pdfPaper.help')}>
                {sel('pdfPageSize', [
                  ['fit', t('opt.pdfPaper.fit')],
                  ['a4', 'A4'],
                  ['letter', t('opt.pdfPaper.letter')],
                  ['legal', t('opt.pdfPaper.legal')],
                  ['continuous', t('opt.pdfPaper.continuous')],
                ])}
              </Row>
              <Row id="imageStamp" name={t('opt.imageStamp')} help={t('opt.imageStamp.help')}>
                {sel('imageStamp', [
                  ['none', t('opt.imageStamp.none')],
                  ['top', t('opt.imageStamp.top')],
                  ['bottom', t('opt.imageStamp.bottom')],
                ])}
              </Row>
              <Row id="downloadFolder" name={t('opt.downloadFolder')} help={tj('opt.example', { file: <span dir="ltr">{example}</span> })}>
                <span class="row folder">
                  <span class="muted">{t('opt.downloads')} /</span>
                  <input id="downloadFolder" type="text" value={s.downloadFolder} placeholder={t('opt.downloadFolder.top')} onChange={(e) => set({ downloadFolder: e.currentTarget.value })} />
                </span>
              </Row>
              <Row id="saveAs" name={t('opt.saveAs')} help={t('opt.saveAs.help')}>
                {toggle('saveAs')}
              </Row>
              <Row id="autoDownload" name={t('opt.autoDownload')} help={t('opt.autoDownload.help')}>
                {toggle('autoDownload')}
              </Row>
              <Row id="copyFit" name={t('opt.copyFit')} help={t('opt.copyFit.help')}>
                {toggle('copyFit')}
              </Row>
            </Group>

            <Group title={t('group.recording')}>
              <Row id="recordTabAudio" name={t('opt.recordTabAudio')} help={t('opt.recordTabAudio.help')}>
                {toggle('recordTabAudio')}
              </Row>
              <Row id="recordMic" name={t('opt.recordMic')} help={t('opt.recordMic.help')}>
                {toggle('recordMic')}
              </Row>
              <Row id="recordCountdown" name={t('opt.recordCountdown')} help={t('opt.recordCountdown.help')}>
                {toggle('recordCountdown')}
              </Row>
              <Row id="recordQuality" name={t('opt.recordQuality')} help={t('opt.recordQuality.help')}>
                {sel('recordQuality', [
                  ['720p', '720p'],
                  ['1080p', t('opt.recordQuality.1080p')],
                  ['1440p', '1440p'],
                ])}
              </Row>
              <Row
                id="recordFile"
                name={t('opt.recordFile')}
                help={mp4Supported() ? t('opt.recordFile.help') : t('opt.recordFile.helpOld')}
              >
                {sel('recordFile', [
                  ['mp4', t('opt.recordFile.mp4')],
                  ['webm', 'WebM'],
                ])}
              </Row>
              <Row id="recordMaxMinutes" name={t('opt.recordMaxMinutes')} help={t('opt.recordMaxMinutes.help')}>
                {number('recordMaxMinutes', 1, 240)}
              </Row>
            </Group>

            <Group title={t('group.text')}>
              <Row id="ocrMode" name={t('opt.ocrMode')} help={t('opt.ocrMode.help')}>
                {sel('ocrMode', [
                  ['auto', t('opt.ocrMode.auto')],
                  ['demand', t('opt.ocrMode.demand')],
                ])}
              </Row>
            </Group>
            <Group title={t('group.feedback')}>
              <Row name={t('opt.rate')} help={t('opt.rate.help')}>
                <button onClick={openReviewPage}>{t('opt.rate.button')}</button>
              </Row>
              <Row name={t('review.report')} help={t('opt.report.help')}>
                <button onClick={openReportPage}>{t('opt.report.button')}</button>
              </Row>
            </Group>
          </>
        )}

        {tab === 'shortcuts' && (
          <>
            <h1>{tabName('shortcuts')}</h1>
            <Group title={t('group.capturefromanytab')}>
              {commands
                .filter((c) => c.name && !c.name.startsWith('_'))
                .map((c) => (
                  <Row key={c.name} name={commandName(c)}>
                    {c.shortcut ? <kbd dir="ltr">{c.shortcut}</kbd> : <span class="muted">{t('opt.notSet')}</span>}
                  </Row>
                ))}
              <div class="row">
                <button onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>{t('opt.changeShortcuts')}</button>
                <span class="muted small">{t('opt.shortcutsNote')}</span>
              </div>
            </Group>
            <Group title={t('group.ontheresultpage')}>
              {RESULT_KEYS.map(([k, d]) => (
                <Row key={k} name={t(`opt.key.${d}` as 'opt.key.copy')}>
                  <kbd dir="ltr">{k}</kbd>
                </Row>
              ))}
            </Group>
          </>
        )}

        {tab === 'advanced' && (
          <>
            <div class="row heading">
              <h1 class="grow">{tabName('advanced')}</h1>
              <button onClick={async () => (setS(await saveSettings(advancedDefaults())), flash(t('opt.advancedReset')))}>{t('opt.resetAdvanced')}</button>
            </div>
            <p class="muted intro">{t('opt.advancedIntro')}</p>

            <Group title={t('group.capturemethod')}>
              <Row id="engine" name={t('opt.engine')} help={t('opt.engine.help')}>
                {sel('engine', [
                  ['auto', t('opt.engine.auto')],
                  ['cdp', t('opt.engine.cdp')],
                  ['scroll', t('opt.engine.scroll')],
                ])}
              </Row>
              <Row id="cdpStrategy" name={t('opt.cdpStrategy')} help={t('opt.cdpStrategy.help')}>
                {sel('cdpStrategy', [
                  ['scroll', t('opt.cdpStrategy.scroll')],
                  ['beyond', t('opt.cdpStrategy.beyond')],
                ])}
              </Row>
              <Row id="maxTileHeight" name={t('opt.maxTileHeight')} help={t('opt.maxTileHeight.help')}>
                {number('maxTileHeight', 1024, 16384, 256)}
              </Row>
              <Row id="colorScheme" name={t('opt.colorScheme')} help={t('opt.colorScheme.help')}>
                {sel('colorScheme', [
                  ['asis', t('opt.colorScheme.asis')],
                  ['light', t('opt.colorScheme.light')],
                  ['dark', t('opt.colorScheme.dark')],
                ])}
              </Row>
            </Group>

            <Group title={t('group.pageloading')}>
              <Row id="lazyPrepass" name={t('opt.lazyPrepass')} help={t('opt.lazyPrepass.help')}>
                {toggle('lazyPrepass')}
              </Row>
              <Row id="maxWaitMs" name={t('opt.maxWaitMs')} help={t('opt.maxWaitMs.help')}>
                {number('maxWaitMs', 0, 30000, 250)}
              </Row>
              <Row id="maxHeightCss" name={t('opt.maxHeightCss')} help={t('opt.maxHeightCss.help')}>
                {number('maxHeightCss', 1000, 200000, 1000)}
              </Row>
              <Row id="fullWidth" name={t('opt.fullWidth')} help={t('opt.fullWidth.help')}>
                {toggle('fullWidth')}
              </Row>
            </Group>

            <Group title={t('group.cleanuprules')}>
              <Row id="cookieSelectors" name={t('opt.cookieSelectors')} help={t('opt.cookieSelectors.help')}>
                <textarea id="cookieSelectors" rows={5} value={s.cookieSelectors} onChange={(e) => set({ cookieSelectors: e.currentTarget.value })} />
              </Row>
              <Row id="chatSelectors" name={t('opt.chatSelectors')} help={t('opt.chatSelectors.help')}>
                <textarea id="chatSelectors" rows={5} value={s.chatSelectors} onChange={(e) => set({ chatSelectors: e.currentTarget.value })} />
              </Row>
              <div class="row">
                <button onClick={() => set({ cookieSelectors: DEFAULT_SETTINGS.cookieSelectors, chatSelectors: DEFAULT_SETTINGS.chatSelectors })}>{t('opt.restoreSelectors')}</button>
              </div>
            </Group>

            <Group title={t('group.files')}>
              <Row id="filenameTemplate" name={t('opt.filenameTemplate')} help={tj('opt.filenameTemplate.help', { tokens: <span dir="ltr">{'{title} {date} {time} {part}'}</span>, file: <span dir="ltr">{example}</span> })}>
                <input id="filenameTemplate" type="text" value={s.filenameTemplate} onChange={(e) => set({ filenameTemplate: e.currentTarget.value })} />
              </Row>
              <Row id="maxSegmentHeight" name={t('opt.maxSegmentHeight')} help={t('opt.maxSegmentHeight.help')}>
                {number('maxSegmentHeight', 500, 16000, 100)}
              </Row>
              <Row id="segmentOverlap" name={t('opt.segmentOverlap')} help={t('opt.segmentOverlap.help')}>
                {sel('segmentOverlap', [
                  [0, t('opt.segmentOverlap.0')],
                  [40, '40 px'],
                  [80, '80 px'],
                ], true)}
              </Row>
              <Row id="multiPart" name={t('opt.multiPart')}>
                {sel('multiPart', [
                  ['separate', t('opt.multiPart.separate')],
                  ['zip', t('opt.multiPart.zip')],
                ])}
              </Row>
              <Row id="lossyQuality" name={t('opt.lossyQuality')} help={t('opt.lossyQuality.help')}>
                {number('lossyQuality', 0.5, 1, 0.01)}
              </Row>
              <Row id="stampDate" name={t('opt.stampDate')} help={t('opt.stampDate.help')}>
                {sel('stampDate', [
                  ['datetime', t('opt.stampDate.datetime')],
                  ['date', t('opt.stampDate.date')],
                  ['iso', t('opt.stampDate.iso')],
                  ['none', t('opt.stampDate.none')],
                ])}
              </Row>
              <Row id="openPreview" name={t('opt.openPreview')}>
                {toggle('openPreview')}
              </Row>
            </Group>

            <Group title={t('group.pdf')}>
              <Row id="pdfMargins" name={t('opt.pdfMargins')}>
                {sel('pdfMargins', [
                  ['none', t('opt.pdfMargins.none')],
                  ['small', t('opt.pdfMargins.small')],
                  ['normal', t('opt.pdfMargins.normal')],
                ])}
              </Row>
              <Row id="pdfOrientation" name={t('opt.pdfOrientation')}>
                {sel('pdfOrientation', [
                  ['auto', t('opt.pdfOrientation.auto')],
                  ['portrait', t('opt.pdfOrientation.portrait')],
                  ['landscape', t('opt.pdfOrientation.landscape')],
                ])}
              </Row>
              <Row id="pdfStamp" name={t('opt.pdfStamp')} help={t('opt.pdfStamp.help')}>
                {toggle('pdfStamp')}
              </Row>
              <Row id="pdfSmaller" name={t('opt.pdfSmaller')} help={t('opt.pdfSmaller.help')}>
                {toggle('pdfSmaller')}
              </Row>
            </Group>

            <Group title={t('group.textrecognition')}>
              <Row id="ocrWholeImage" name={t('opt.ocrWholeImage')} help={t('opt.ocrWholeImage.help')}>
                {sel('ocrWholeImage', [
                  ['auto', t('opt.ocrWholeImage.auto')],
                  ['always', t('opt.ocrWholeImage.always')],
                  ['never', t('opt.ocrWholeImage.never')],
                ])}
              </Row>
              <Row id="ocrThreshold" name={t('opt.ocrThreshold')} help={t('opt.ocrThreshold.help')}>
                {toggle('ocrThreshold')}
              </Row>
              <Row name={t('opt.languages')} help={t('opt.languages.help')}>
                <span class="row">
                  {BUNDLED_OCR_LANGUAGES.map((l) => (
                    <label class="inline" key={l}>
                      <input
                        type="checkbox"
                        checked={s.ocrLanguages.includes(l)}
                        onChange={(e) => set({ ocrLanguages: e.currentTarget.checked ? [...s.ocrLanguages, l] : s.ocrLanguages.filter((x) => x !== l) })}
                      />
                      {l === 'eng' ? 'English' : l}
                    </label>
                  ))}
                </span>
              </Row>
            </Group>
          </>
        )}

        {tab === 'backup' && (
          <>
            <h1>{tabName('backup')}</h1>
            <Group title={t('group.settingsfile')}>
              <Row name={t('opt.saveyoursettings')} help={t('opt.saveyoursettings.help')}>
                <button onClick={exportJson}>{t('opt.export')}</button>
              </Row>
              <Row name={t('opt.loadsettingsfromafile')}>
                <label class="button">
                  {t('opt.import')}
                  <input type="file" accept="application/json,.json" class="sr-only" onChange={(e) => importJson(e.currentTarget.files?.[0])} />
                </label>
              </Row>
            </Group>
            <Group title={t('lib.title')}>
              <Row name={t('opt.library')} help={t('opt.library.help')}>
                <button onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/library.html') })}>{t('opt.library.open')}</button>
              </Row>
            </Group>
            <Group title={t('group.reset')}>
              <Row name={t('opt.reseteverything')} help={t('opt.reseteverything.help')}>
                <button class="danger" onClick={async () => (setS(await saveSettings(DEFAULT_SETTINGS)), flash(t('opt.allReset')))}>
                  {t('opt.resetAll')}
                </button>
              </Row>
            </Group>
          </>
        )}
        {msg && (
          <p class="notice info" role="status">
            {msg}
          </p>
        )}
      </main>
    </div>
  );
}
