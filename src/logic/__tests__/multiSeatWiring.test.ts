import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../../../scripts/browser/android-matrix-screens.mjs';

/**
 * In the APP 3 Player Chess is played at ONE DEVICE, by humans and bots in any mix (commands #89 - #91). The server and the wire contract exist (command #92, multiSeatWire.ts), but the online screens are
 * step T6 (MULTISEAT_SPEC.md section 11), so Quick Match, Challenge a Friend, Tournaments and Spectate do not know it, and no file of the app uses the contract yet. It is a mode of its own, like 4 Player Chess: not a `GameVariant`, so it can be combined with no variant and no picker lists it. Pinned here place by place; the step that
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

  it('the Play menu has ONE button for it, on the 3 Player Variations card; none in the Online, Bots or Local cards (command #91)', () => {
    const menu = read('src/screens/PlayModeSelectScreen.tsx');
    expect(menu.match(/onPress=\{onThreePlayer\}/g)).toHaveLength(1);
    expect(menu.match(/testID="three-player-chess-button"/g)).toHaveLength(1);
    const start = menu.indexOf('testID="three-player-variations-card"');
    expect(start).toBeGreaterThan(menu.indexOf('>Local</Text>'));
    expect(menu.slice(start)).toContain('testID="three-player-chess-button"');
    const threeCards = menu.slice(menu.indexOf('>Online</Text>'), start);
    expect(threeCards).toContain('>Bots</Text>');
    expect(threeCards.replace(/\{\/\*[\s\S]*?\*\/\}/g, '')).not.toMatch(MULTI_SEAT);
    expect(menu).not.toMatch(/onBotThreePlayer|three-player-bots/);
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

  it('the online contract waits for T6: nothing the app runs imports it', () => {
    expect(own).toContain('src/logic/multiSeatWire.ts');
    for (const file of [...own, 'App.tsx', 'src/api/socket.ts']) expect(importsOf(file), file).not.toMatch(/multiSeatWire'/);
  });

  it('one game screen and one setup screen, whoever plays; without a bot no WebView is mounted', () => {
    expect(own.filter((file) => file.startsWith('src/screens/')).sort()).toEqual(['src/screens/MultiSeatGameScreen.tsx', 'src/screens/MultiSeatPreviewScreen.tsx', 'src/screens/MultiSeatSetupScreen.tsx']);
    expect(read('src/screens/MultiSeatGameScreen.tsx')).toContain('{withBots && <MultiSeatBotBridge ref={bridgeRef} />}');
  });

  it('the setup is the 4 Player one: the same component on both screens, which counts its seats itself', () => {
    for (const file of ['src/screens/MultiSeatSetupScreen.tsx', 'src/screens/FourPlayerSetupScreen.tsx']) expect(read(file), file).toContain('<SeatSetup');
    expect(read('src/components/SeatSetup.tsx')).toContain('{seats.map((controller, seat) => {');
  });

  it('the bot search is reached only by the bot\'s own files and the game screen: the board and the clocks never load it', () => {
    const users = own.filter((file) => /multiSeat\/bot'/.test(importsOf(file)));
    expect(users.sort()).toEqual(['src/logic/multiSeatBotProtocol.ts', 'src/logic/useMultiSeatBot.ts', 'src/screens/MultiSeatGameScreen.tsx']);
    expect(read('src/logic/multiSeat/index.ts')).not.toContain('./bot');
  });
});

describe('App.tsx', () => {
  const app = read('App.tsx');

  it('menu -> who plays each seat -> the shared time control step -> the game -> menu; Back goes one step back with the choices kept; the test seams are not used', () => {
    for (const line of [
      "onThreePlayer={() => setScreen({ name: 'threePlayerSetup', setup: defaultSetup(3) })}",
      "onPickBot={(seat) => setScreen({ name: 'threePlayerBotSelect', setup, seat })}",
      "onSelect={(bot) => setScreen({ name: 'threePlayerSetup', setup: withSeat(setup, seat, controllerForBot(bot)) })}",
      "onContinue={() => setScreen({ name: 'threePlayerTimeControl', setup })}",
      "onSelect={(timeControl) => setScreen({ name: 'threePlayerGame', setup, timeControl })}",
    ])
      expect(app).toContain(line);
    expect(app.match(/onBack=\{\(\) => setScreen\(\{ name: 'threePlayerSetup', setup \}\)\}/g)).toHaveLength(2);
    expect(/<MultiSeatGameScreen[^\n]*\/>/.exec(app)![0]).toBe(
      "<MultiSeatGameScreen setup={screen.setup} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />",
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
  it('opens the setup, its rules sheet and both kinds of game, the games judged by the multi-seat board rule', () => {
    const entry = (id: string) => (SCREENS as { id: string }[]).find((screen) => screen.id === id);
    const start = [{ label: '3 Player Chess' }];
    expect(entry('setup-three-player')).toMatchObject({ webOnly: true, steps: expect.arrayContaining(start) });
    expect(entry('rules-three-player')).toMatchObject({ webOnly: true, steps: expect.arrayContaining([...start, { id: 'how-to-play' }]) });
    expect(entry('game-three-player-bots')).toMatchObject({ boardKind: 'multiSeat', orientation: 'portrait', webOnly: true, steps: expect.arrayContaining([...start, { text: '5 min' }]) });
    const humans = [{ label: 'Blue: human' }, { label: 'Yellow: human' }];
    expect(entry('game-three-player')).toMatchObject({ boardKind: 'multiSeat', orientation: 'portrait', webOnly: true, steps: expect.arrayContaining([...start, ...humans, { text: '5 min' }]) });
  });
});
