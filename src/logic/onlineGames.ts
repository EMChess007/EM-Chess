import type { FourVariant } from './fourPlayer/state';
import type { MultiVariant } from './multiSeatWire';

/**
 * THE GAMES THE ONLINE CARD OFFERS BESIDES THE 2-PLAYER VARIANTS (command #35). Quick Match and Challenge a Friend show one chip row: the 2-player variants (`GameVariant`, components/VariantSelector)
 * and these four "4 Player Variations". A chip of this kind routes to the game's own queue (Quick Match: `four_join_queue` / `bug_join_queue`) or its own friend room (Challenge a Friend:
 * `four_room_*` / `bug_room_*`); the 2-player chips go to `join_queue` / `create_challenge` as before.
 */
export type FourSeatGame = 'fourPlayerChess' | 'fourPlayerGiveaway' | 'chaturaji' | 'crazyBughouse';

export const FOUR_SEAT_GAMES: readonly { value: FourSeatGame; label: string }[] = [
  { value: 'fourPlayerChess', label: '4 Player\nChess' },
  { value: 'fourPlayerGiveaway', label: '4 Player\nGiveaway' },
  { value: 'chaturaji', label: 'Chaturaji' },
  { value: 'crazyBughouse', label: 'Crazy\nBughouse' },
];

/** The name the screens and the lists show for each game, on one line. */
export const FOUR_SEAT_GAME_TITLES: Readonly<Record<FourSeatGame, string>> = {
  fourPlayerChess: '4 Player Chess',
  fourPlayerGiveaway: '4 Player Giveaway',
  chaturaji: 'Chaturaji',
  crazyBughouse: 'Crazy Bughouse',
};

/**
 * 3, 5 and 6 Player Chess (commands #93, #97), beside the four: their own engine and their own events (`multi_*`: the queue starts with a person in every seat, the friend room fills empty seats
 * with bots). Never a `FourSeatGame`: nothing of the 4-seat code may take one for one of its variants. Their chips stand before the 4 Player ones.
 */
export type MultiSeatGame = 'threePlayerChess' | 'fivePlayerChess' | 'sixPlayerChess';
export const MULTI_SEAT_GAMES: readonly { value: MultiSeatGame; label: string }[] = [
  { value: 'threePlayerChess', label: '3 Player\nChess' },
  { value: 'fivePlayerChess', label: '5 Player\nChess' },
  { value: 'sixPlayerChess', label: '6 Player\nChess' },
];

const VARIANT_OF_MULTI_GAME: Readonly<Record<MultiSeatGame, MultiVariant>> = { threePlayerChess: 'threePlayer', fivePlayerChess: 'fivePlayer', sixPlayerChess: 'sixPlayer' };
export const isMultiSeatGame = (value: string): value is MultiSeatGame => MULTI_SEAT_GAMES.some((game) => game.value === value);
/** The wire's variant of a chip of this family. */
export const multiVariantOfGame = (game: MultiSeatGame): MultiVariant => VARIANT_OF_MULTI_GAME[game];
/** Every game of the chip row that has its own queue and friend room. */
export type SeatGame = FourSeatGame | MultiSeatGame;

export const isFourSeatGame =(value: unknown): value is FourSeatGame => typeof value === 'string' && (value as string) in FOUR_SEAT_GAME_TITLES;

/** The 4-seat engine's variant of a game; null for Crazy Bughouse (its own engine). */
export function fourVariantOfGame(game: FourSeatGame): FourVariant | null {
  return game === 'fourPlayerChess' ? 'ffa' : game === 'fourPlayerGiveaway' ? 'giveaway' : game === 'chaturaji' ? 'chaturaji' : null;
}

export function gameOfFourVariant(variant: FourVariant): FourSeatGame {
  return variant === 'giveaway' ? 'fourPlayerGiveaway' : variant === 'chaturaji' ? 'chaturaji' : 'fourPlayerChess';
}
