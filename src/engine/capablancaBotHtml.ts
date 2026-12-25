import { CAPABLANCA_BOT_BUNDLE_SOURCE } from './generated/capablancaBotBundle';
import { buildBotHtml } from './botWebViewHtml';
import { CAPABLANCA_BOT_ERROR_PREFIX, CAPABLANCA_BOT_READY_LINE } from './capablancaBotClient';

/** The page of the Capablanca bot's hidden WebView (command #80): the shared bot page (botWebViewHtml.ts) around the generated bundle. */
export const buildCapablancaBotHtml = (bundleSource: string = CAPABLANCA_BOT_BUNDLE_SOURCE): string =>
  buildBotHtml({
    bundleSource,
    globalName: '__emCapablancaBot',
    handler: 'handleCapablancaBotMessage',
    readyLine: CAPABLANCA_BOT_READY_LINE,
    errorPrefix: CAPABLANCA_BOT_ERROR_PREFIX,
  });
