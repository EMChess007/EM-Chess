import type { MultiSeatBotJob, MultiSeatBotReply } from '../logic/multiSeatBotProtocol';
import { createBotBridge, type BotBridgeHandle } from './createBotBridge';
import { buildMultiSeatBotHtml, createMultiSeatBotClient } from './multiSeatBotClient';

export type MultiSeatBotBridgeHandle = BotBridgeHandle<MultiSeatBotJob, MultiSeatBotReply>;

/** Command #90: the multi-seat bot's search in a hidden WebView, one for all bot seats of a game (createBotBridge.tsx; on the web build there is none and every request is rejected). */
const MultiSeatBotBridge = createBotBridge<MultiSeatBotJob, MultiSeatBotReply>({ name: 'Multi-seat bot', buildHtml: buildMultiSeatBotHtml, createClient: createMultiSeatBotClient });

export default MultiSeatBotBridge;
