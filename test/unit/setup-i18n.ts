// Unit tests run without an extension page, so load the English catalogues the way a page would.
import enCore from '../../src/i18n/en/core';
import enUi from '../../src/i18n/en/ui';
import { useMessages } from '../../src/i18n/t';

useMessages('en', [enCore, enUi], [enCore, enUi]);
