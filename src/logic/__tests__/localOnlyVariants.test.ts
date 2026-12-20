import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCAL_ONLY_VARIANTS, isLocalOnlyVariant } from '../localOnlyVariants';
import { TOURNAMENT_EXCLUDED_VARIANTS, variantFromWireFlags, variantTitlePrefix, variantWireFlags } from '../onlineVariants';

/**
 * Capablanca C2 (command #77) kept Capablanca and Capablanca Random Local-only; C4 (#79) added Bots; C5 (#81) gave the server their rules; C6a (command #82)
 * shipped their ONLINE play. Pinned here, mode by mode: Local, Bots, Online (quick pairing), Challenge, Tournaments and Spectate all offer / show them, and the
 * online screens route them to their own 10 x 8 game (no chess.js). The Local-only list is EMPTY (a literal).
 */
const root = path.join(__dirname, '..', '..', '..');
const src = (file: string) => readFileSync(path.join(root, file), 'utf8');
const CAPABLANCA_IDS = ['capablanca', 'capablancaRandom'] as const;

describe('Capablanca / Capablanca Random in every mode (C6a)', () => {
  it('no variant is Local-only any more', () => {
    expect(LOCAL_ONLY_VARIANTS).toEqual([]);
    expect(isLocalOnlyVariant('capablanca')).toBe(false);
    expect(isLocalOnlyVariant('capablancaRandom')).toBe(false);
  });

  it('they have their OWN wire flags (the server runs them), each alone - never a classic game, never combined', () => {
    const on = (flags: Record<string, boolean>) => Object.keys(flags).filter((key) => flags[key]);
    expect(on({ ...variantWireFlags('capablanca') })).toEqual(['isCapablanca']);
    expect(on({ ...variantWireFlags('capablancaRandom') })).toEqual(['isCapablancaRandom']);
    expect(variantFromWireFlags({ isCapablanca: true })).toBe('capablanca');
    expect(variantFromWireFlags({ isCapablancaRandom: true })).toBe('capablancaRandom');
    expect(on({ ...variantWireFlags('classic') })).toEqual([]);
    expect(variantTitlePrefix('capablanca')).toBe('Capablanca · ');
    expect(variantTitlePrefix('capablancaRandom')).toBe('Capablanca Random · ');
  });

  it('Online (quick pairing) and Challenge: the shared online selector offers both (rendered: playMenuIds.dom.test.tsx) and the screens send variantWireFlags', () => {
    const selector = src('src/components/VariantSelector.tsx');
    for (const id of CAPABLANCA_IDS) expect(selector).toContain(`{ value: '${id}', label: `);
    expect(selector).toContain('OPTIONS.filter((o) => !LOCAL_ONLY_VARIANTS.includes(o.value))');
    expect(src('src/screens/MatchmakingScreen.tsx')).toContain('...variantWireFlags(variant),');
    expect(src('src/screens/ChallengeScreen.tsx')).toContain('...variantWireFlags(variant),');
  });

  it('Tournaments: both are tournament variants (only Setup Chess is excluded)', () => {
    expect(TOURNAMENT_EXCLUDED_VARIANTS).toEqual(['setupChess']);
    expect(src('src/screens/TournamentScreen.tsx')).toContain('excludeVariants={TOURNAMENT_EXCLUDED_VARIANTS}');
  });

  it('Local and Bots: the Play menu keeps their rows; Bots routes to CapablancaBotGame', () => {
    const menu = src('src/screens/PlayModeSelectScreen.tsx');
    expect(menu).toContain('card="local" variant="capablanca"');
    expect(menu).toContain('card="local" variant="capablancaRandom"');
    expect(menu).toContain('card="bots" variant="capablanca"');
    expect(menu).toContain('card="bots" variant="capablancaRandom"');
    expect(src('src/screens/BotGameScreen.tsx')).toContain('if (props.capablanca) {');
  });

  it('the online game and Spectate route a Capablanca room to their own 10 x 8 screens (rendered: capablancaOnline.dom.test.tsx)', () => {
    const online = src('src/screens/OnlineGameScreen.tsx');
    expect(online).toContain('const capablanca = capablancaVariantOfFlags(props.match);');
    expect(online).toContain('<CapablancaOnlineGame');
    const spectator = src('src/screens/SpectatorGameScreen.tsx');
    expect(spectator).toContain('const capablanca = capablancaVariantOfFlags(state);');
    expect(spectator).toContain('<CapablancaSpectatorView');
    // the 10 x 8 screens never build a chess.js engine
    for (const file of ['src/screens/CapablancaOnlineGame.tsx', 'src/screens/CapablancaSpectatorView.tsx', 'src/logic/capablancaOnline.ts']) {
      expect(src(file), file).not.toMatch(/from '(chess\.js|\.\.\/logic\/ChessEngine|\.\/ChessEngine)'/);
      expect(src(file), file).not.toContain('new ChessEngine(');
    }
    // both lock landscape while open (portrait again on close: useLandscapeLock)
    expect(src('src/screens/CapablancaOnlineGame.tsx')).toContain('useLandscapeLock();');
    expect(src('src/screens/CapablancaSpectatorView.tsx')).toContain('useLandscapeLock();');
  });
});
