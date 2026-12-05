import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installRecBar } from '../content/recbar';

// Injected into the tab being recorded (chrome.scripting, activeTab); never declared in the manifest.
export default defineUnlistedScript(() => installRecBar());
