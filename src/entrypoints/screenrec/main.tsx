import { render } from 'preact';
import { App } from '../../pages/screenrec/App';
import '../../pages/shared/ui.css';
import '../../pages/screenrec/screenrec.css';

render(<App />, document.getElementById('app')!);
