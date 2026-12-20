import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCAL_ONLY_VARIANTS } from '../localOnlyVariants';
import { variantFromWireFlags, variantTitlePrefix, variantWireFlags } from '../onlineVariants';

/**
 * Capablanca C2 (command #77): Capablanca and Capablanca Random are played ONLY in Local until the bot (C4) and the server (C5 / C6) exist. Pinned here:
 * the Local-only list (literal), that no online selector / wire flag / Bots row can carry them, and that the Local card has them.
 */
const root = path.join(__dirname, '..', '..', '..');
const src = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('Local-only variants (Capablanca, Capablanca Random)', () => {
  it('the list is exactly the two Capablanca variants (the selector rendered without them: playMenuIds.dom.test.tsx / variantSelectorSelected.dom.test.tsx)', () => {
    expect(LOCAL_ONLY_VARIANTS).toEqual(['capablanca', 'capablancaRandom']);
  });

  it('C5 (command #81): they have their OWN wire flags (the server runs them), each alone - never a classic game, never combined', () => {
    const on = (flags: Record<string, boolean>) => Object.keys(flags).filter((key) => flags[key]);
    expect(on({ ...variantWireFlags('capablanca') })).toEqual(['isCapablanca']);
    expect(on({ ...variantWireFlags('capablancaRandom') })).toEqual(['isCapablancaRandom']);
    expect(variantFromWireFlags({ isCapablanca: true })).toBe('capablanca');
    expect(variantFromWireFlags({ isCapablancaRandom: true })).toBe('capablancaRandom');
    expect(on({ ...variantWireFlags('classic') })).toEqual([]);
    expect(variantTitlePrefix('capablanca')).toBe('Capablanca · ');
    expect(variantTitlePrefix('capablancaRandom')).toBe('Capablanca Random · ');
  });

  it('the shared online selector filters them out; the Play menu has them in the Local and (C4) Bots cards; Spectate and the online screens never name them', () => {
    expect(src('src/components/VariantSelector.tsx')).toContain('OPTIONS.filter((o) => !LOCAL_ONLY_VARIANTS.includes(o.value))');
    const menu = src('src/screens/PlayModeSelectScreen.tsx');
    expect(menu).toContain('card="local" variant="capablanca"');
    expect(menu).toContain('card="local" variant="capablancaRandom"');
    // C4 (command #79): Bots plays them through CapablancaBotGame (BotGameScreen routes the `capablanca` prop there; the picker is the shared BotSelectScreen)
    expect(menu).toContain('card="bots" variant="capablanca"');
    expect(menu).toContain('card="bots" variant="capablancaRandom"');
    expect(src('src/screens/BotGameScreen.tsx')).toContain('if (props.capablanca) {');
    expect(menu).not.toMatch(/card="(online|challenge|tournament|spectate)\w*" variant="capablanca/);
    for (const file of [
      'src/screens/OnlineGameScreen.tsx',
      'src/screens/SpectatorGameScreen.tsx',
      'src/screens/ChallengeScreen.tsx',
      'src/screens/TournamentScreen.tsx',
      'src/screens/MatchmakingScreen.tsx',
    ]) {
      expect(src(file).toLowerCase(), file).not.toContain('capablanca');
    }
  });
});
