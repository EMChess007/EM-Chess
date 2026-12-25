import type { CapablancaBotReply } from '../logic/capablancaBotProtocol';
import { createCapablancaBotClient, type CapablancaBotJob } from './capablancaBotClient';
import { buildCapablancaBotHtml } from './capablancaBotHtml';
import { createBotBridge, type BotBridgeHandle } from './createBotBridge';

export type CapablancaBotBridgeHandle = BotBridgeHandle<CapablancaBotJob, CapablancaBotReply>;

/** Command #80: the Capablanca bot's search in a hidden WebView (createBotBridge.tsx; on the web build there is none and every request is rejected). */
const CapablancaBotBridge = createBotBridge<CapablancaBotJob, CapablancaBotReply>({
  name: 'Capablanca bot',
  buildHtml: () => buildCapablancaBotHtml(),
  createClient: createCapablancaBotClient,
});

export default CapablancaBotBridge;
