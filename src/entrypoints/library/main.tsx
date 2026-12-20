import { render } from 'preact';
import { initI18n } from '../../i18n/page';
import { App } from '../../pages/library/App';
import '../../pages/shared/ui.css';
import '../../pages/library/library.css';
import { t } from '../../i18n/t';

// Text comes from the chosen language's catalogue, so load it before the first render.
void initI18n().then(() => {
  document.title = `${t('lib.title')} · Hushshot`;
  render(<App />, document.getElementById('app')!);
});
