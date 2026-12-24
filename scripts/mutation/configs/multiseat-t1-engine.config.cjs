// Mutation set for the multi-seat rules engine, T1 (command #87; MULTISEAT_SPEC.md sections 3 and 5-7). Each mutant breaks ONE rule branch; all expected KILLED by
// multiSeatRules.test.ts (3 / 5 / 6 seats) or multiSeatOracle.test.ts (2 seats = chess.js).
//   npm run mutate -- scripts/mutation/configs/multiseat-t1-engine.config.cjs
const MOVES = 'src/logic/multiSeat/moves.ts';
const GAME = 'src/logic/multiSeat/game.ts';
const STATE = 'src/logic/multiSeat/state.ts';

module.exports = {
  copy: ['src', 'package.json', 'tsconfig.json', 'vitest.config.mts'],
  junction: ['node_modules'],
  cmd: 'npx vitest run --project logic src/logic/__tests__/multiSeatRules.test.ts src/logic/__tests__/multiSeatOracle.test.ts --reporter=dot --bail=1',
  mutantTimeoutMs: 60 * 1000,
  mutants: [
    // moves
    ['Q1: the shared cells of two branches offered twice', MOVES, 'if (i >= line.fresh) offer', 'if (i >= 0) offer'],
    ['Q8: a living king may be captured', MOVES, ' && !(typeOf(piece) === KING && mask & (1 << seatOf(piece)))', ''],
    ['Q3: a grey king may not be captured', MOVES, '!(typeOf(piece) === KING && mask & (1 << seatOf(piece)))', '!(typeOf(piece) === KING)'],
    ['grey pieces attack', MOVES, 'const hostile = mask & ~(1 << seat);', 'const hostile = ~(1 << seat);'],
    ['only the next seat gives check', MOVES, 'const hostile = mask & ~(1 << seat);', 'const hostile = mask & (1 << ((seat + 1) % seats));'],
    ['a pawn keeps going "forward" in another half', MOVES, '(ownerOf(cell) === seat ? near.forward : near.back)[0]', 'near.forward[0]'],
    ['a pawn captures one way only', MOVES, '[...near.forwardLeft, ...near.forwardRight]', '[...near.forwardLeft]'],
    ['a pawn does not choose its half when it captures through the centre', MOVES, '[...near.forwardLeft, ...near.forwardRight]', '[...near.forwardLeft.slice(0, 1), ...near.forwardRight.slice(0, 1)]'],
    // Not listed, EQUIVALENT: dropping only `ownerOf(from) === seat`. On rank 2 of another half the next cell is rank 1, the end of the way, so there is no second step
    // (pinned: "double step from its own rank 2 only", the pawn on 1b2 has the four promotions and nothing else).
    ['double step from rank 3 instead of rank 2', MOVES, 'ownerOf(from) === seat && rankOf(from) === 1 &&', 'ownerOf(from) === seat && rankOf(from) === 2 &&'],
    ['double step from any rank', MOVES, 'ownerOf(from) === seat && rankOf(from) === 1 &&', 'ownerOf(from) === seat &&'],
    ['double step onto an occupied cell', MOVES, ' && cells[two] === EMPTY)', ')'],
    ['Q6: a pawn takes its own side en passant', MOVES, 'to === state.ep && ownerOf(to) !== seat', 'to === state.ep'],
    ['en passant leaves the pawn on the board', MOVES, "  if (move.kind === 'enPassant') cells[move.to + FILES] = EMPTY;\n", ''],
    ['no promotion to a knight', MOVES, '[QUEEN, ROOK, BISHOP, KNIGHT]', '[QUEEN, ROOK, BISHOP]'],
    ['castling out of check', MOVES, '[king, king + step, king + 2 * step]', '[king + step, king + 2 * step]'],
    ['castling over an attacked cell', MOVES, '[king, king + step, king + 2 * step]', '[king, king + 2 * step]'],
    ['castling into check', MOVES, '[king, king + step, king + 2 * step]', '[king, king + step]'],
    ['castling over a piece', MOVES, 'if (!free || ', 'if ('],
    ['a move may leave the own king attacked', MOVES, 'return !attackedOn(state.seats, after, mask, move.from === king ? move.to : king, seat);', 'return true;'],
    ['the king is looked for where it was', MOVES, 'move.from === king ? move.to : king', 'king'],
    // game
    ['the last eliminated is ranked last', GAME, 'state.seats - i)', 'activeSeats(state).length + 1 + i)'],
    ['castling rights survive an elimination', GAME, 'castling: state.castling & ~(3 << (seat * 2)), quiet: 0', 'quiet: 0'],
    ['Q5: an elimination does not restart the count', GAME, 'quiet: 0, seen: {} };', 'seen: {} };'],
    ['kings only: grey pieces count', GAME, ' || !isActive(state, seatOf(piece))', ''],
    ['kings only is never a draw', GAME, "    if (onlyKingsLeft(next)) return finish(next, 'kingsOnly', events);\n", ''],
    ['Q2: a stalemated player is eliminated', GAME, 'if (isInCheck(next, seat)) {', 'if (moves.length === 0) {'],
    ['Q2: a stalemate with two left is passed', GAME, "      if (active === 2) return finish(next, 'stalemate', events);\n", ''],
    ['Q2: a stalemate with three left is a draw', GAME, 'if (active === 2)', 'if (active <= 3)'],
    ['a pass is not a turn of the 50 rounds', GAME, 'turn: nextActiveSeat(next, seat), quiet: next.quiet + 1 };', 'turn: nextActiveSeat(next, seat) };'],
    ['everybody stalemated: one pass too many', GAME, 'if (passes === active)', 'if (passes > active)'],
    ['threefold is fourfold', GAME, 'const REPETITIONS_FOR_DRAW = 3;', 'const REPETITIONS_FOR_DRAW = 4;'],
    ['50 rounds counted as 100 turns for any number of players', GAME, 'QUIET_ROUNDS_FOR_DRAW * active', 'QUIET_ROUNDS_FOR_DRAW * 2'],
    ['50 rounds counted with the eliminated seats', GAME, 'QUIET_ROUNDS_FOR_DRAW * active', 'QUIET_ROUNDS_FOR_DRAW * next.seats'],
    ['a king move keeps the castling rights', GAME, '  if (mover === KING) castling &= ~(3 << (seat * 2));\n', ''],
    ['a rook captured in its corner keeps the right', GAME, ' & ~castlingBitOf(move.to)', ''],
    ['a pawn move does not restart the count', GAME, 'mover === PAWN || move.captured !== EMPTY', 'move.captured !== EMPTY'],
    ['a capture does not restart the count', GAME, 'mover === PAWN || move.captured !== EMPTY', 'mover === PAWN'],
    ['resigning out of turn passes the turn', GAME, 'seat === state.turn ? { ...left, turn: nextActiveSeat(left, seat) } : left', '{ ...left, turn: nextActiveSeat(left, state.turn) }'],
    // state
    ['repetition: the en passant cell always counts', STATE, 'epUsable ? state.ep : -1', 'state.ep'],
    ['repetition: castling rights do not count', STATE, 'activeMask(state), state.castling, ', 'activeMask(state), '],
  ],
};
