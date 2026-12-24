import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../../../scripts/browser/android-matrix-screens.mjs';

/**
 * 3 Player Chess is LOCAL ONLY for now (command #89; bots are step T4, online T6 - MULTISEAT_SPEC.md section 11). It is a mode of its own, like 4 Player Chess: not a `GameVariant`, so it can
 * be combined with no variant and no picker lists it. Pinned here place by place; the step that opens a mode changes its line on purpose. The menu itself is rendered in
 * screens/__tests__/multiSeatLocal.dom.test.tsx.
 */
const root = path.join(__dirname, '..', '..', '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const MULTI_SEAT = /multi-?seat|threePlayer|three-player|3 Player Chess/i;

describe('only the local game offers it', () => {
  it.each([
    'src/components/VariantSelector.tsx',
    'src/logic/onlineVariants.ts',
    'src/logic/onlineGames.ts',
    'src/logic/localOnlyVariants.ts',
    'src/logic/friendCodeJoin.ts',
    'src/logic/activeGame.ts',
    'src/logic/onlineRejoin.ts',
    'src/logic/bots.ts',
    'src/api/socket.ts',
    'src/types/multiplayer.ts',
    'src/screens/BotSelectScreen.tsx',
    'src/screens/BotGameScreen.tsx',
    'src/screens/MatchmakingScreen.tsx',
    'src/screens/ChallengeScreen.tsx',
    'src/screens/TournamentScreen.tsx',
    'src/screens/SpectatorGameScreen.tsx',
    'src/screens/OnlineGameScreen.tsx',
    'src/screens/LocalGameScreen.tsx',
  ])('%s does not know it', (file) => {
    expect(read(file)).not.toMatch(MULTI_SEAT);
  });

  it('the Play menu has one button for it, on a card of its own: none in the Bots, Local or Online cards', () => {
    const menu = read('src/screens/PlayModeSelectScreen.tsx');
    expect(menu.match(/onPress=\{onThreePlayer\}/g)).toHaveLength(1);
    const card = menu.slice(menu.indexOf('testID="three-player-card"'));
    expect(card.slice(0, card.indexOf('</Pressable>'))).toContain('testID="three-player-chess-button"');
    expect(menu).not.toMatch(/variant="(multiSeat|threePlayer)/);
  });

  it('the screen and what it is made of reach no server, no bot, no premove, no saved game and no finished-game record', () => {
    const own = [
      ...readdirSync(path.join(root, 'src/logic')).filter((file) => /^(use)?multiSeat.*\.ts$/i.test(file)).map((file) => `src/logic/${file}`),
      ...readdirSync(path.join(root, 'src/components')).filter((file) => /^MultiSeat.*\.tsx$/.test(file)).map((file) => `src/components/${file}`),
      'src/screens/MultiSeatGameScreen.tsx',
    ];
    expect(own.length).toBeGreaterThanOrEqual(9);
    for (const file of own) {
      const imports = read(file).match(/from '[^']+'/g)!.join('\n');
      expect(imports, file).not.toMatch(/\/api\/|socket|bot|premove|activeGame|gamePayload|savedGames|gameHistory|\.\/ChessEngine|chess\.js|\.\/GameScreen/i);
    }
  });
});

describe('App.tsx', () => {
  const app = read('App.tsx');

  it('menu -> the shared time control step -> the game -> menu; the test seam is not used', () => {
    expect(app).toContain("onThreePlayer={() => setScreen({ name: 'threePlayerTimeControl' })}");
    expect(app).toContain("onSelect={(timeControl) => setScreen({ name: 'threePlayerGame', timeControl })}");
    const element = /<MultiSeatGameScreen[^\n]*\/>/.exec(app)![0];
    expect(element).toBe("<MultiSeatGameScreen timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />");
  });

  it('the board-turning choice is restored at startup', () => {
    expect(app).toContain('    restoreMultiSeatViewSetting();');
  });

  it('nothing saves or restores a local game of it, exactly as for a local 4 Player game', () => {
    expect(app).not.toMatch(/saveActiveGame\([^\n]*(threePlayer|multiSeat)/i);
    expect(read('src/screens/FourPlayerGameScreen.tsx')).not.toContain('saveActiveGame');
  });
});

describe('the device matrix', () => {
  it('opens the game and its rules sheet, in portrait, judged by the multi-seat board rule', () => {
    const entry = (id: string) => (SCREENS as { id: string }[]).find((screen) => screen.id === id);
    expect(entry('game-three-player')).toMatchObject({ boardKind: 'multiSeat', orientation: 'portrait', webOnly: true, steps: expect.arrayContaining([{ label: '3 Player Chess' }, { text: '5 min' }]) });
    expect(entry('rules-three-player')).toMatchObject({ orientation: 'portrait', webOnly: true });
  });
});
