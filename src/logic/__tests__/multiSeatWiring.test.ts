import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../../../scripts/browser/android-matrix-screens.mjs';

/**
 * 3 Player Chess is played LOCALLY (command #89) and against BOTS (command #90); online is step T6 (MULTISEAT_SPEC.md section 11), so Quick Match, Challenge a Friend, Tournaments and Spectate
 * do not know it. It is a mode of its own, like 4 Player Chess: not a `GameVariant`, so it can be combined with no variant and no picker lists it. Pinned here place by place; the step that
 * opens a mode changes its line on purpose. The menu itself is rendered in screens/__tests__/multiSeatLocal.dom.test.tsx.
 */
const root = path.join(__dirname, '..', '..', '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const MULTI_SEAT = /multi-?seat|threePlayer|three-player|3 Player Chess/i;

describe('only the local game and the bots offer it', () => {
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

  it('the Play menu has two buttons for it: the local game on a card of its own, and one in the Bots card; none in the Online or Local cards', () => {
    const menu = read('src/screens/PlayModeSelectScreen.tsx');
    expect(menu.match(/onPress=\{onThreePlayer\}/g)).toHaveLength(1);
    const card = menu.slice(menu.indexOf('testID="three-player-card"'));
    expect(card.slice(0, card.indexOf('</Pressable>'))).toContain('testID="three-player-chess-button"');
    expect(menu.match(/onPress=\{onBotThreePlayer\}/g)).toHaveLength(1);
    const bots = menu.slice(menu.indexOf('>Bots</Text>'), menu.indexOf('>Local</Text>'));
    expect(bots).toContain('testID="three-player-bots-button"');
    expect(menu.slice(menu.indexOf('>Online</Text>'), menu.indexOf('>Bots</Text>'))).not.toMatch(MULTI_SEAT);
    expect(menu).not.toMatch(/variant="(multiSeat|threePlayer)/);
  });

  const own = [
    ...readdirSync(path.join(root, 'src/logic')).filter((file) => /^(use)?multiSeat.*\.ts$/i.test(file)).map((file) => `src/logic/${file}`),
    ...readdirSync(path.join(root, 'src/components')).filter((file) => /^MultiSeat.*\.tsx$/.test(file)).map((file) => `src/components/${file}`),
    ...readdirSync(path.join(root, 'src/screens')).filter((file) => /^MultiSeat.*\.tsx$/.test(file)).map((file) => `src/screens/${file}`),
  ];
  const importsOf = (file: string) => read(file).match(/from '[^']+'/g)!.join('\n');

  it('the screens and what they are made of reach no server, no saved game and no finished-game record', () => {
    expect(own.length).toBeGreaterThanOrEqual(16);
    for (const file of own) expect(importsOf(file), file).not.toMatch(/\/api\/|socket|activeGame|gamePayload|savedGames|gameHistory|\.\/ChessEngine|chess\.js|\.\/GameScreen/i);
  });

  it('the LOCAL game has no bot and no premove', () => {
    expect(importsOf('src/screens/MultiSeatGameScreen.tsx')).not.toMatch(/bot|premove/i);
    expect(read('src/screens/MultiSeatGameScreen.tsx')).not.toMatch(/ownSeat|onPremove/);
  });

  it('the bot search is reached only by the bot\'s own files: the board, the local game and the clocks never load it', () => {
    const users = own.filter((file) => /multiSeat\/bot'/.test(importsOf(file)));
    expect(users.sort()).toEqual(['src/logic/multiSeatBotProtocol.ts', 'src/logic/useMultiSeatBot.ts', 'src/screens/MultiSeatBotGameScreen.tsx']);
    expect(read('src/logic/multiSeat/index.ts')).not.toContain('./bot');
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

  it('Bots: menu -> colour and bots -> the shared time control step -> the game -> menu; Back goes one step back with the choices kept', () => {
    for (const line of [
      "onBotThreePlayer={() => setScreen({ name: 'threePlayerBotSetup', setup: defaultBotSetup(3) })}",
      "onPickBot={(seat) => setScreen({ name: 'threePlayerBotSelect', setup, seat })}",
      "onSelect={(bot) => setScreen({ name: 'threePlayerBotSetup', setup: withBotElo(setup, seat, bot.elo) })}",
      "onContinue={() => setScreen({ name: 'threePlayerBotTimeControl', setup })}",
      "onSelect={(timeControl) => setScreen({ name: 'threePlayerBotGame', setup, timeControl })}",
    ])
      expect(app).toContain(line);
    expect(app.match(/onBack=\{\(\) => setScreen\(\{ name: 'threePlayerBotSetup', setup \}\)\}/g)).toHaveLength(2);
    expect(/<MultiSeatBotGameScreen[^\n]*\/>/.exec(app)![0]).toBe(
      "<MultiSeatBotGameScreen setup={screen.setup} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />",
    );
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
    const bots = [{ label: '3 Player Chess vs bots' }];
    expect(entry('setup-three-player-bots')).toMatchObject({ orientation: 'portrait', webOnly: true, steps: expect.arrayContaining(bots) });
    expect(entry('game-three-player-bots')).toMatchObject({ boardKind: 'multiSeat', orientation: 'portrait', webOnly: true, steps: expect.arrayContaining([...bots, { text: '5 min' }]) });
  });
});
