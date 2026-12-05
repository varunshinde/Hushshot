import { render } from 'preact';
import { App } from '../../pages/recording/App';
import '../../pages/shared/ui.css';
import '../../pages/recording/recording.css';

render(<App />, document.getElementById('app')!);
