import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../../../scripts/browser/android-matrix-screens.mjs';
import { FOUR_SEAT_GAMES, MULTI_SEAT_GAMES, isFourSeatGame, isMultiSeatGame, multiVariantOfGame } from '../onlineGames';

/**
 * 3, 5 and 6 Player Chess are played at one device, by humans and bots in any mix (commands #89 - #91, #94, #96), and online (commands #93, #97: Quick Match, Challenge a Friend, Spectate), on the
 * same screens. It is a mode of its own, like 4 Player Chess:
 * not a `GameVariant`, so it can be combined with no variant, and the 2-player screens, the bot screens and the tournaments do not know it. Pinned here place by place; the step that opens a mode changes its
 * line on purpose. The menu itself is rendered in screens/__tests__/multiSeatLocal.dom.test.tsx, the online screens in multiSeatOnline.dom.test.tsx.
 */
const root = path.join(__dirname, '..', '..', '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const MULTI_SEAT = /multi-?seat|(three|five|six)-?Player|[356] Player Chess/i;

describe('a mode of its own', () => {
  it.each([
    'src/logic/onlineVariants.ts',
    'src/logic/localOnlyVariants.ts',
    'src/logic/bots.ts',
    'src/api/socket.ts',
    'src/types/multiplayer.ts',
    'src/screens/BotSelectScreen.tsx',
    'src/screens/BotGameScreen.tsx',
    'src/screens/MatchmakingScreen.tsx',
    'src/screens/TournamentScreen.tsx',
    'src/screens/SpectatorGameScreen.tsx',
    'src/screens/OnlineGameScreen.tsx',
    'src/screens/LocalGameScreen.tsx',
  ])('%s does not know it', (file) => {
    expect(read(file)).not.toMatch(MULTI_SEAT);
  });

  it('no 2-player variant is called so: the chip of the online pickers is a seat game beside the 4 Player ones, not a GameVariant', () => {
    const selector = read('src/components/VariantSelector.tsx');
    expect(/export type GameVariant =[\s\S]*?;/.exec(selector)![0]).not.toMatch(MULTI_SEAT);
    expect(MULTI_SEAT_GAMES).toEqual([
      { value: 'threePlayerChess', label: '3 Player\nChess' },
      { value: 'fivePlayerChess', label: '5 Player\nChess' },
      { value: 'sixPlayerChess', label: '6 Player\nChess' },
    ]);
    expect(MULTI_SEAT_GAMES.map(({ value }) => multiVariantOfGame(value))).toEqual(['threePlayer', 'fivePlayer', 'sixPlayer']);
    const four = FOUR_SEAT_GAMES.map(({ value }) => value as string);
    for (const { value } of MULTI_SEAT_GAMES) {
      expect(four).not.toContain(value);
      expect([isMultiSeatGame(value), isFourSeatGame(value)]).toEqual([true, false]);
    }
    for (const other of [...FOUR_SEAT_GAMES.map(({ value }) => value), 'classic', 'horde'] as const) expect(isMultiSeatGame(other), other).toBe(false);
  });

  it('the Play menu has ONE button for each number of players, on the Multi Player Variations card; none in the Online, Bots or Local cards (commands #91, #94)', () => {
    const menu = read('src/screens/PlayModeSelectScreen.tsx');
    const start = menu.indexOf('testID="multi-player-variations-card"');
    expect(start).toBeGreaterThan(menu.indexOf('>Local</Text>'));
    for (const [seats, id] of [[3, 'three'], [5, 'five'], [6, 'six']]) {
      expect(menu.split(`onPress={() => onMultiSeat(${seats})}`)).toHaveLength(2);
      expect(menu.split(`testID="${id}-player-chess-button"`)).toHaveLength(2);
      expect(menu.slice(start)).toContain(`testID="${id}-player-chess-button"`);
    }
    const threeCards = menu.slice(menu.indexOf('>Online</Text>'), start);
    expect(threeCards).toContain('>Bots</Text>');
    // the Online card names it among the games of its two buttons, as it names the 4 Player ones
    expect(threeCards.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace('in a room (3, 5 or 6 Player Chess, 4 Player Chess, 4 Player Giveaway, Chaturaji, Crazy Bughouse)', '')).not.toMatch(MULTI_SEAT);
    expect(menu).not.toMatch(/onBotThreePlayer|three-player-bots/);
    expect(menu).not.toMatch(/variant="(multiSeat|threePlayer)/);
  });

  const own = [
    ...readdirSync(path.join(root, 'src/logic')).filter((file) => /^(use)?multiSeat.*\.ts$/i.test(file)).map((file) => `src/logic/${file}`),
    ...readdirSync(path.join(root, 'src/components')).filter((file) => /^MultiSeat.*\.tsx$/.test(file)).map((file) => `src/components/${file}`),
    ...readdirSync(path.join(root, 'src/screens')).filter((file) => /^MultiSeat.*\.tsx$/.test(file)).map((file) => `src/screens/${file}`),
  ];
  const importsOf = (file: string) => read(file).match(/from '[^']+'/g)!.join('\n');

  const ONLINE = [
    'src/logic/multiSeatOnlineSession.ts',
    'src/logic/useMultiSeatOnlineGame.ts',
    'src/screens/MultiSeatMatchmakingScreen.tsx',
    'src/screens/MultiSeatOnlineGameScreen.tsx',
  ];

  it('the local game and what it is made of reach no server; nothing of the mode reaches a finished-game record', () => {
    expect(own.length).toBeGreaterThanOrEqual(22);
    expect(own).toEqual(expect.arrayContaining(ONLINE));
    for (const file of own) {
      expect(importsOf(file), file).not.toMatch(/gamePayload|savedGames|gameHistory|\.\/ChessEngine|chess\.js|\.\/GameScreen/i);
      if (!ONLINE.includes(file)) expect(importsOf(file), file).not.toMatch(/\/api\/|socket|activeGame/i);
    }
  });

  it('the online game is judged by the server alone: no bot, no local clock and no Undo on its screen', () => {
    for (const file of ONLINE) expect(importsOf(file), file).not.toMatch(/multiSeat\/bot|BotBridge|useMultiSeatBot|playMove|premoveOf/);
    expect(read('src/screens/MultiSeatOnlineGameScreen.tsx')).not.toMatch(/playLocal|undoLocal|onBot/);
  });

  it('one setup screen and one game screen for each of the two ways to play; without a bot no WebView is mounted', () => {
    expect(own.filter((file) => file.startsWith('src/screens/')).sort()).toEqual([
      'src/screens/MultiSeatGameScreen.tsx',
      'src/screens/MultiSeatMatchmakingScreen.tsx',
      'src/screens/MultiSeatOnlineGameScreen.tsx',
      'src/screens/MultiSeatPreviewScreen.tsx',
      'src/screens/MultiSeatSetupScreen.tsx',
    ]);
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
      "onMultiSeat={(seats) => setScreen({ name: 'multiSeatSetup', setup: defaultSetup(seats) })}",
      "onPickBot={(seat) => setScreen({ name: 'multiSeatBotSelect', setup, seat })}",
      "onSelect={(bot) => setScreen({ name: 'multiSeatSetup', setup: withSeat(setup, seat, controllerForBot(bot)) })}",
      "onContinue={() => setScreen({ name: 'multiSeatTimeControl', setup })}",
      "onSelect={(timeControl) => setScreen({ name: 'multiSeatGame', setup, timeControl })}",
    ])
      expect(app).toContain(line);
    expect(app.match(/onBack=\{\(\) => setScreen\(\{ name: 'multiSeatSetup', setup \}\)\}/g)).toHaveLength(2);
    expect(/<MultiSeatGameScreen[^\n]*\/>/.exec(app)![0]).toBe(
      "<MultiSeatGameScreen setup={screen.setup} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />",
    );
  });

  it('the board-turning choice is restored at startup', () => {
    expect(app).toContain('    restoreMultiSeatViewSetting();');
  });

  it('nothing saves or restores a local game of it, exactly as for a local 4 Player game', () => {
    expect(app.match(/screen\.name === '(threePlayer|multiSeat)\w*'\) \{\n\s*void saveActiveGame/g)).toEqual([expect.stringContaining("'threePlayerOnlineGame'")]);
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

  it.each([['five', 5], ['six', 6]])('and those of %s players, whose game is judged in landscape', (id, seats) => {
    const entry = (name: string) => (SCREENS as { id: string }[]).find((screen) => screen.id === name);
    const start = [{ label: `${seats} Player Chess` }];
    expect(entry(`setup-${id}-player`)).toMatchObject({ webOnly: true, steps: expect.arrayContaining(start) });
    expect(entry(`game-${id}-player`)).toMatchObject({ boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true, steps: expect.arrayContaining([...start, { text: '5 min' }]) });
    expect(entry(`board-${id}-player`)).toMatchObject({ orientation: 'portrait', webOnly: true, steps: expect.arrayContaining([{ id: `players-${seats}` }]) });
  });
});
