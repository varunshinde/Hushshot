import { render } from 'preact';
import { initI18n } from '../../i18n/page';
import { App } from '../../pages/popup/App';
import '../../pages/shared/ui.css';
import '../../pages/popup/popup.css';

// Text comes from the chosen language's catalogue, so load it before the first render.
void initI18n().then(() => render(<App />, document.getElementById('app')!));
