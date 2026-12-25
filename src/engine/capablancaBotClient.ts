// The Capablanca bot's side of the shared WebView bot client (botWebViewClient.ts): its two lines, its protocol, its types. Unit-tested in capablancaBotClient.test.ts.

import { BOT_READY_TIMEOUT_MS, BOT_REPLY_MARGIN_MS, createBotWebViewClient, type BotWebViewClient, type BotWebViewClientDeps, type BotWebViewState, type BotWire } from './botWebViewClient';
import { CAPABLANCA_BOT_PROTOCOL_VERSION, parseCapablancaBotReply, type CapablancaBotReply, type CapablancaBotRequest } from '../logic/capablancaBotProtocol';

/** The page's first line once the bundle is loaded (capablancaBotHtml.ts). */
export const CAPABLANCA_BOT_READY_LINE = 'CAPA_BOT_READY';
/** The page's line when the bundle failed to load or a request threw (no id: it fails every request already sent). */
export const CAPABLANCA_BOT_ERROR_PREFIX = 'CAPA_BOT_ERROR:';
export const CAPABLANCA_BOT_READY_TIMEOUT_MS = BOT_READY_TIMEOUT_MS;
export const CAPABLANCA_BOT_REPLY_MARGIN_MS = BOT_REPLY_MARGIN_MS;

export type CapablancaBotClientState = BotWebViewState;
export type CapablancaBotClientDeps = BotWebViewClientDeps;
export type CapablancaBotJob = Omit<CapablancaBotRequest, 'v' | 'id'>;
export type CapablancaBotClient = BotWebViewClient<CapablancaBotJob, CapablancaBotReply>;

export const CAPABLANCA_BOT_WIRE: BotWire<CapablancaBotReply> = {
  version: CAPABLANCA_BOT_PROTOCOL_VERSION,
  readyLine: CAPABLANCA_BOT_READY_LINE,
  errorPrefix: CAPABLANCA_BOT_ERROR_PREFIX,
  parseReply: parseCapablancaBotReply,
};

export const createCapablancaBotClient = (deps: CapablancaBotClientDeps): CapablancaBotClient => createBotWebViewClient<CapablancaBotRequest, CapablancaBotReply>(CAPABLANCA_BOT_WIRE, deps);
