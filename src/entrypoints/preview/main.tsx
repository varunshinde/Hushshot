import { render } from 'preact';
import { initI18n } from '../../i18n/page';
import { App } from '../../pages/preview/App';
import '../../pages/shared/ui.css';
import '../../pages/preview/preview.css';
import '../../annotate/ui/annotate.css';
import { t } from '../../i18n/t';

// Text comes from the chosen language's catalogue, so load it before the first render.
void initI18n().then(() => {
  document.title = t('title.preview');
  render(<App />, document.getElementById('app')!);
});

if (import.meta.env.MODE === 'e2e') {
  import('../../pages/preview/test-hooks').then((m) => Object.assign(globalThis, { __lcPreviewTest: m.previewTestHooks }));
}
