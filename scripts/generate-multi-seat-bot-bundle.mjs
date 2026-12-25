#!/usr/bin/env node
/**
 * Command #90: builds the multi-seat bot (src/logic/multiSeatBotProtocol.ts and every file it imports: logic/multiSeat/*) into ONE self-contained JavaScript bundle and writes it as a string
 * constant to src/engine/generated/multiSeatBotBundle.ts, for the hidden WebView of MultiSeatBotBridge.tsx. How it is built: scripts/lib/botBundle.mjs (shared with the Capablanca bot).
 *
 *   node scripts/generate-multi-seat-bot-bundle.mjs           writes the generated file
 *   node scripts/generate-multi-seat-bot-bundle.mjs --check   exits 1 when the generated file differs from what the sources give (multiSeatBotBundle.test.ts runs it)
 */
import { botBundle } from './lib/botBundle.mjs';

const { buildBundle, buildGeneratedFile, main } = botBundle({
  label: 'multi-seat bot',
  entry: 'src/logic/multiSeatBotProtocol.ts',
  out: 'src/engine/generated/multiSeatBotBundle.ts',
  globalName: '__emMultiSeatBot',
  constant: 'MULTI_SEAT_BOT_BUNDLE_SOURCE',
  script: 'generate-multi-seat-bot-bundle.mjs',
  test: 'multiSeatBotBundle.test.ts',
});
export { buildBundle, buildGeneratedFile };

main(import.meta.url);
