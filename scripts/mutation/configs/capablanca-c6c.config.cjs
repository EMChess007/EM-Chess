// Mutation set for Capablanca C6c (command #84): the two C4 survivors of the bot (CAPABLANCA_SPEC.md section 10: the check extension and the stalemate score) and
// the new stop-reason word of the Diagnostics line. Each mutant breaks ONE real rule; all expected KILLED by capablancaBotC6c.test.ts (positions built by hand).
//   npm run mutate -- scripts/mutation/configs/capablanca-c6c.config.cjs
const F = 'src/logic/capablancaBot.ts';
const m = (name, find, replace) => [name, F, find, replace];

module.exports = {
  copy: ['src', 'package.json', 'tsconfig.json', 'vitest.config.mts'],
  junction: ['node_modules'],
  cmd: 'npx vitest run src/logic/__tests__/capablancaBotC6c.test.ts --reporter=dot --bail=1',
  mutantTimeoutMs: 3 * 60 * 1000,
  mutants: [
    m('bot: no check extension', '  if (inCheck) depth += 1;\n', ''),
    m('bot: the draw scores 50 (the constant)', 'export const DRAW = 0;', 'export const DRAW = 50;'),
    m(
      'bot: stalemate in the full-width search scores 50',
      '  if (moves.length === 0) return inCheck ? -(MATE - ply) : DRAW;\n  if (b.halfmoveClock() >= 100) return DRAW;',
      '  if (moves.length === 0) return inCheck ? -(MATE - ply) : 50;\n  if (b.halfmoveClock() >= 100) return DRAW;',
    ),
    m('stop reason: the 2500 ms cap reported as the clock', "return limits.thinkMs >= CAPABLANCA_BOT_MAX_THINK_MS ? 'cap' : 'clock';", "return limits.thinkMs > CAPABLANCA_BOT_MAX_THINK_MS ? 'cap' : 'clock';"),
    m('stop reason: the clock reported as the cap', "return limits.thinkMs >= CAPABLANCA_BOT_MAX_THINK_MS ? 'cap' : 'clock';", "return 'cap';"),
    m('stop reason: budget never named', "  if (reply.nodes >= limits.nodeBudget) return 'budget';\n", ''),
    m('stop reason: depth never named', "  if (reply.depth >= limits.maxDepth) return 'depth';\n", ''),
    m('stop reason: no search reported as a mate', "  if (reply.depth === 0) return 'instant';\n", ''),
  ],
};
