#!/usr/bin/env node
/**
 * Command #80: builds the Capablanca bot (src/logic/capablancaBotProtocol.ts and every file it imports: capablancaBot.ts, logic/capablanca/*, boardGeometry.ts)
 * into ONE self-contained JavaScript bundle and writes it as a string constant to src/engine/generated/capablancaBotBundle.ts. The hidden WebView
 * (src/engine/CapablancaBotBridge.tsx, page in capablancaBotHtml.ts) runs it with the WebView's JIT, like Stockfish. How it is built: scripts/lib/botBundle.mjs.
 *
 *   node scripts/generate-capablanca-bot-bundle.mjs           writes the generated file
 *   node scripts/generate-capablanca-bot-bundle.mjs --check   exits 1 when the generated file differs from what the sources give (capablancaBotBundle.test.ts runs it)
 */
import { botBundle } from './lib/botBundle.mjs';

export const ENTRY = 'src/logic/capablancaBotProtocol.ts';
export const OUT = 'src/engine/generated/capablancaBotBundle.ts';
/** The global the bundle sets: the entry module's exports. */
export const GLOBAL_NAME = '__emCapablancaBot';

const { buildBundle, buildGeneratedFile, main } = botBundle({
  label: 'Capablanca bot',
  entry: ENTRY,
  out: OUT,
  globalName: GLOBAL_NAME,
  constant: 'CAPABLANCA_BOT_BUNDLE_SOURCE',
  script: 'generate-capablanca-bot-bundle.mjs',
  test: 'capablancaBotBundle.test.ts',
});
export { buildBundle, buildGeneratedFile };

main(import.meta.url);
