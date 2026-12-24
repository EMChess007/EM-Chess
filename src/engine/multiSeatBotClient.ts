// The multi-seat bot's side of the shared WebView bot client (botWebViewClient.ts): its two lines, its protocol, its page. Unit-tested in multiSeatBotBundle.test.ts.

import { MULTI_SEAT_BOT_PROTOCOL_VERSION, parseMultiSeatBotReply, type MultiSeatBotJob, type MultiSeatBotReply, type MultiSeatBotRequest } from '../logic/multiSeatBotProtocol';
import { createBotWebViewClient, type BotWebViewClient, type BotWebViewClientDeps } from './botWebViewClient';
import { buildBotHtml } from './botWebViewHtml';
import { MULTI_SEAT_BOT_BUNDLE_SOURCE } from './generated/multiSeatBotBundle';

export const MULTI_SEAT_BOT_READY_LINE = 'MULTI_SEAT_BOT_READY';
export const MULTI_SEAT_BOT_ERROR_PREFIX = 'MULTI_SEAT_BOT_ERROR:';

export const createMultiSeatBotClient = (deps: BotWebViewClientDeps): BotWebViewClient<MultiSeatBotJob, MultiSeatBotReply> =>
  createBotWebViewClient<MultiSeatBotRequest, MultiSeatBotReply>(
    { version: MULTI_SEAT_BOT_PROTOCOL_VERSION, readyLine: MULTI_SEAT_BOT_READY_LINE, errorPrefix: MULTI_SEAT_BOT_ERROR_PREFIX, parseReply: parseMultiSeatBotReply },
    deps,
  );

export const buildMultiSeatBotHtml = (): string =>
  buildBotHtml({
    bundleSource: MULTI_SEAT_BOT_BUNDLE_SOURCE,
    globalName: '__emMultiSeatBot',
    handler: 'handleMultiSeatBotMessage',
    readyLine: MULTI_SEAT_BOT_READY_LINE,
    errorPrefix: MULTI_SEAT_BOT_ERROR_PREFIX,
  });
