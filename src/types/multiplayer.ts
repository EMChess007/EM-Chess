import type { PieceColor, SpellCast } from './chess';
import type { CrazyhouseState, ReservePieceType } from '../logic/crazyhouse';
import type { SpellChessState } from '../logic/spellChess';
import type { OnlineVariantFlags } from '../logic/onlineVariants';

// Mirrors backend/src/game/types.ts by hand — the mobile app and backend are separate npm
// projects with no shared module boundary, so this is a deliberate duplicate of the wire
// contract rather than an import. Keep the two in sync if the protocol ever changes.

export interface OnlineTimeControl {
  initialSeconds: number;
  incrementSeconds: number;
}

export type GameOverReason =
  | 'checkmate'
  | 'stalemate'
  | 'draw'
  | 'repetition'
  | 'timeout'
  | 'abandonment'
  | 'resignation'
  | 'kingOfTheHill'
  | 'threeCheck'
  | 'fogOfWar'
  | 'giveaway'
  | 'atomic'
  | 'duckChess'
  | 'spellChess'
  | 'horde'
  | 'racingKings';
// Torpedo and Knightmate have no result reason of their own: they end like standard chess (checkmate, stalemate, draw, repetition ...). A Knightmate flag fall against
// an opponent holding only a royal knight arrives as { reason: 'timeout', winner: null }, a draw.

export interface JoinQueuePayload {
  timeControl: OnlineTimeControl;
  isChess960?: boolean;
  isKingOfTheHill?: boolean;
  isThreeCheck?: boolean;
  isSetupChess?: boolean;
  isFogOfWar?: boolean;
  isGiveaway?: boolean;
  isAtomic?: boolean;
  isDuckChess?: boolean;
  isSpellChess?: boolean;
  isHorde?: boolean;
  isRacingKings?: boolean;
  /** Torpedo -- see torpedo.ts. Mutually exclusive with every other variant. */
  isTorpedo?: boolean;
  /** Knightmate -- see knightmate.ts. Mutually exclusive with every other variant. */
  isKnightmate?: boolean;
  /** Capablanca (10 x 8) -- see logic/capablanca. Mutually exclusive with every other variant. Sent once the online UI ships (C6). */
  isCapablanca?: boolean;
  /** Capablanca Random (CRC) -- the SERVER picks the start setup per game. Mutually exclusive with every other variant. */
  isCapablancaRandom?: boolean;
  /** Crazyhouse — see crazyhouse.ts. Mutually exclusive with every other variant. */
  isCrazyhouse?: boolean;
}

export interface MakeMovePayload {
  roomId: string;
  from: string;
  to: string;
  /** 'k' is only ever legal in Giveaway (a pawn may promote to a king there); 'm' (the Commoner) only in Knightmate, where 'n' is never legal. */
  promotion?: 'n' | 'b' | 'r' | 'q' | 'k' | 'm' | 'a' | 'c';
  /** Duck Chess only — where the duck goes as the second half of the turn; required with every move that does
   * not capture a king (the server refuses the whole turn otherwise). */
  duckTo?: string;
  /** Spell Chess only — the spell (if any) cast immediately before this move. The server recomputes a Freeze's
   * `squares` itself, so only `type`+`center`/`square` need to be sent; at most one per turn. */
  spell?: { type: 'freeze'; center: string } | { type: 'jump'; square: string };
  /** Crazyhouse only — a DROP: place this reserve piece on `to` (`from` is ignored; send the same square). The server
   * validates it against the room's own reserve and king safety, exactly like a move. */
  drop?: ReservePieceType;
}

export interface RejoinGamePayload {
  roomId: string;
  playerToken: string;
}

export interface ResignPayload {
  roomId: string;
}

export interface OfferDrawPayload {
  roomId: string;
}

export interface RespondDrawPayload {
  roomId: string;
  accept: boolean;
}

export interface SendChatPayload {
  roomId: string;
  text: string;
}

export interface MatchFoundPayload {
  roomId: string;
  color: PieceColor;
  playerToken: string;
  opponent: { userId: string | null };
  timeControl: OnlineTimeControl;
  isChess960: boolean;
  isKingOfTheHill: boolean;
  isThreeCheck: boolean;
  isSetupChess: boolean;
  isFogOfWar: boolean;
  isGiveaway: boolean;
  isAtomic: boolean;
  isDuckChess: boolean;
  isSpellChess: boolean;
  /** Horde — see horde.ts: the room started from the Horde position (36 White pawns, no White king). */
  isHorde: boolean;
  /** Racing Kings -- see racingKings.ts: a checking move is illegal; a king on rank 8 wins (both kings there = draw). */
  isRacingKings?: boolean;
  /** Torpedo -- see torpedo.ts: a pawn may step one or two squares from any rank. */
  isTorpedo?: boolean;
  /** Knightmate -- see knightmate.ts: the royal piece is a knight ('k'), the ordinary king a Commoner ('m'); a pawn promotes to q / r / b / m, never n. */
  isKnightmate?: boolean;
  /** Capablanca (10 x 8): `fen` is the 10 x 8 start; promotion may also be 'a' (Archbishop) / 'c' (Chancellor). Absent from older servers. */
  isCapablanca?: boolean;
  /** Capablanca Random: `fen` is the CRC start the SERVER chose (the same for both players and spectators); rejoin / spectate also send it as `initialFen`. */
  isCapablancaRandom?: boolean;
  /** Crazyhouse — see crazyhouse.ts: reserves start empty, so match_found needs no state. */
  isCrazyhouse: boolean;
  /** From Position (command #53): a direct challenge that started from the challenger's own FEN (`fen` below IS that start position). Ordinary chess, unrated. Absent otherwise. */
  isFromPosition?: boolean;
  fen: string;
  whiteMs: number;
  blackMs: number;
  /** Fog of War only — this recipient's own current visibility (square names); see
   * ChessBoard's visibleSquares prop. Even the classical starting position isn't fully visible
   * to either side under this variant's rule, so it's populated from the very first
   * `match_found` already. Omitted outside Fog of War. */
  visibleSquares?: string[];
}

export interface OpponentMovePayload {
  /** Omitted together (along with `san`) when this move happened outside the Fog of War
   * recipient's own visibility — the new (redacted) `fen`/`turn`/clocks/`visibleSquares` still
   * arrive, just not what specifically happened. Always present outside Fog of War. */
  from?: string;
  to?: string;
  promotion?: 'n' | 'b' | 'r' | 'q' | 'k' | 'm' | 'a' | 'c';
  san?: string;
  /** Duck Chess only — the square the duck was just placed on (absent after a king capture) and where it now
   * stands. */
  duck?: string;
  duckSquare?: string | null;
  /** Spell Chess only — the spell (if any) cast immediately before this move, and the full resulting state
   * (charges/cooldowns/pending effects). */
  spell?: SpellCast;
  spellState?: SpellChessState;
  /** Crazyhouse only — set when the move was a drop (from === to === the square), and the full state afterwards
   * (reserves + promoted squares), authoritative from the server like duckSquare. */
  drop?: ReservePieceType;
  crazyhouse?: CrazyhouseState;
  fen: string;
  turn: PieceColor;
  whiteMs: number;
  blackMs: number;
  /** Fog of War only — see MatchFoundPayload.visibleSquares. */
  visibleSquares?: string[];
}

export interface GameOverPayload {
  reason: GameOverReason;
  winner: PieceColor | null;
}

export interface DrawOfferedPayload {
  by: PieceColor;
}

export interface ChatMessagePayload {
  from: PieceColor;
  text: string;
  sentAt: number;
}

export interface RejoinStatePayload {
  fen: string;
  /** From Position rooms only: the position the game STARTED from (`fen` is the live one). Absent otherwise. */
  initialFen?: string;
  isFromPosition?: boolean;
  turn: PieceColor;
  color: PieceColor;
  timeControl: OnlineTimeControl;
  isChess960: boolean;
  isKingOfTheHill: boolean;
  isThreeCheck: boolean;
  isSetupChess: boolean;
  isFogOfWar: boolean;
  isGiveaway: boolean;
  isAtomic: boolean;
  isDuckChess: boolean;
  /** Duck Chess only — where the duck stands now. */
  duckSquare?: string | null;
  isSpellChess: boolean;
  /** Horde — see horde.ts: the room started from the Horde position (36 White pawns, no White king). */
  isHorde: boolean;
  /** Racing Kings -- see racingKings.ts: a checking move is illegal; a king on rank 8 wins (both kings there = draw). */
  isRacingKings?: boolean;
  /** Torpedo -- see torpedo.ts: a pawn may step one or two squares from any rank. */
  isTorpedo?: boolean;
  /** Knightmate -- see knightmate.ts: the royal piece is a knight ('k'), the ordinary king a Commoner ('m'); a pawn promotes to q / r / b / m, never n. */
  isKnightmate?: boolean;
  /** Capablanca (10 x 8): `fen` is the 10 x 8 start; promotion may also be 'a' (Archbishop) / 'c' (Chancellor). Absent from older servers. */
  isCapablanca?: boolean;
  /** Capablanca Random: `fen` is the CRC start the SERVER chose (the same for both players and spectators); rejoin / spectate also send it as `initialFen`. */
  isCapablancaRandom?: boolean;
  /** Crazyhouse — see crazyhouse.ts: reserves start empty, so match_found needs no state. */
  isCrazyhouse: boolean;
  /** Spell Chess only — charges/cooldowns/pending effects right now. */
  spellState?: SpellChessState;
  /** Crazyhouse only — reserves and promoted squares right now. */
  crazyhouse?: CrazyhouseState;
  whiteMs: number;
  blackMs: number;
  /** Each entry's fields are all omitted together for a Fog of War move this viewer never
   * witnessed — always fully populated outside Fog of War. */
  moves: { from?: string; to?: string; promotion?: string; san?: string; duck?: string; spell?: SpellCast; drop?: ReservePieceType }[];
  /** Fog of War only — see MatchFoundPayload.visibleSquares. */
  visibleSquares?: string[];
  opponentConnected: boolean;
}

/** Same live game state a rejoining player gets, minus the two fields that only make sense for
 * an actual seated player — see the backend's identical type for why. */
export type SpectateStatePayload = Omit<RejoinStatePayload, 'color' | 'opponentConnected'>;

/** What `rejoin_game` answers when the game already ENDED while this player was offline (the server keeps the result for a few
 * minutes — see the backend's FINISHED_RETENTION_MS): the result, alongside a refusal (`ok: false`) so that app builds from before this
 * existed, which only read ok/error/state, behave exactly as they always did. Mirrors the backend type. */
export interface RejoinFinishedAck {
  ok: false;
  error: string;
  finished: true;
  gameOver: GameOverPayload;
}

/** The ack to `rejoin_game`: live state to resume, a plain refusal, or the result of a game that just ended. */
export type RejoinAck = Ack<{ state: RejoinStatePayload }> | RejoinFinishedAck;

export interface SpectatorMovePayload extends OpponentMovePayload {
  mover: PieceColor;
}

/** A live 2-player game in the Spectate list. Since command #83 the server sends every variant flag; they are optional here because an older server sends only `isChess960`. */
export interface ActiveGameSummary extends Partial<Omit<OnlineVariantFlags, 'isChess960'>> {
  roomId: string;
  timeControlLabel: string;
  isChess960: boolean;
  whiteUsername: string;
  blackUsername: string;
}

export interface CreateChallengePayload {
  timeControl: OnlineTimeControl;
  isChess960?: boolean;
  isKingOfTheHill?: boolean;
  isThreeCheck?: boolean;
  isSetupChess?: boolean;
  isFogOfWar?: boolean;
  isGiveaway?: boolean;
  isAtomic?: boolean;
  isDuckChess?: boolean;
  isSpellChess?: boolean;
  isHorde?: boolean;
  isRacingKings?: boolean;
  isTorpedo?: boolean;
  isKnightmate?: boolean;
  /** Capablanca (10 x 8) -- see logic/capablanca. Mutually exclusive with every other variant. Sent once the online UI ships (C6). */
  isCapablanca?: boolean;
  /** Capablanca Random (CRC) -- the SERVER picks the start setup per game. Mutually exclusive with every other variant. */
  isCapablancaRandom?: boolean;
  /** Crazyhouse — see crazyhouse.ts. Mutually exclusive with every other variant. */
  isCrazyhouse?: boolean;
  timeControlLabel?: string;
  /** From Position (command #53): the challenger's start position (a direct challenge only; the server refuses it in the queue and in tournaments). */
  initialFen?: string;
}

export interface JoinChallengePayload {
  code: string;
}

// --- Setup Chess (blind, simultaneous army-building before the room is created) --------------

export interface SetupChessPieceWire {
  square: string;
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
}

/** Sent to both players the instant they're paired for a Setup Chess game — replaces
 * `match_found` for this one variant, since no room/roomId exists until both armies are in. */
export interface SetupChessPairedPayload {
  pairingId: string;
  color: PieceColor;
  opponent: { userId: string | null };
  timeControl: OnlineTimeControl;
}

export interface SubmitSetupChessPayload {
  pairingId: string;
  pieces: SetupChessPieceWire[];
}

export type Ack<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

// --- Tournaments -------------------------------------------------------------

export type TournamentStatus = 'lobby' | 'active' | 'finished';

/** Every 2-player variant flag a tournament carries (the same set as the queue / challenge: logic/onlineVariants.ts). Setup Chess is
 * refused by the server; From Position is a challenge only (`initialFen` is never sent). */
export type TournamentVariantFlags = OnlineVariantFlags;

export interface CreateTournamentPayload extends Partial<TournamentVariantFlags> {
  name: string;
  timeControl: OnlineTimeControl;
  timeControlLabel?: string;
}

export interface JoinTournamentPayload {
  code: string;
}

export interface TournamentIdPayload {
  tournamentId: string;
}

export interface TournamentParticipantSummary {
  userId: string;
  username: string;
}

export interface TournamentLobbyState extends Partial<TournamentVariantFlags> {
  id: string;
  code: string;
  name: string;
  timeControl: OnlineTimeControl;
  status: TournamentStatus;
  creatorUserId: string;
  participants: TournamentParticipantSummary[];
}

export interface TournamentStandingRow {
  userId: string;
  username: string;
  points: number;
  played: number;
}

export interface TournamentNextMatch extends Partial<TournamentVariantFlags> {
  status: 'pending' | 'active';
  opponentUsername: string;
  timeControl: OnlineTimeControl;
  roomId: string | null;
  playerToken: string | null;
  color: PieceColor | null;
  fen: string | null;
  whiteMs: number | null;
  blackMs: number | null;
  /** Fog of War only: this player's own visible squares at the start. */
  visibleSquares?: string[];
}

export interface TournamentStandingsPayload extends Partial<TournamentVariantFlags> {
  standings: TournamentStandingRow[];
  status: TournamentStatus;
  yourNextMatch: TournamentNextMatch | null;
}

/** Same shape as MatchFoundPayload — a tournament match is an ordinary game room in every
 * respect once it starts, so the client reuses OnlineGameScreen unchanged for it. */
export interface TournamentMatchReadyPayload extends Partial<TournamentVariantFlags> {
  roomId: string;
  color: PieceColor;
  playerToken: string;
  opponent: { userId: string; username: string };
  timeControl: OnlineTimeControl;
  fen: string;
  whiteMs: number;
  blackMs: number;
  /** Fog of War only: this recipient's own visible squares (`fen` is their redacted view). */
  visibleSquares?: string[];
}
