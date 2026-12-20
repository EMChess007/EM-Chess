# Capablanca chess (10 x 8): spec

Steps: C0 board geometry (done, PR #59) - **C1a rules engine + classic Capablanca, proven by perft (this step)** - C1b Capablanca Random (CRC) + SAN / FEN /
results - C2 pieces + Local UI - C3 landscape - C4 bot - C5 backend (the engine is GENERATED into the backend by a sync script, like fourPlayer) - C6 online.

## 1. What changes, what is reused (CHECKLIST.md section 1)

C1a adds a self-contained rules engine in `src/logic/capablanca/` (pure TypeScript: no React, React Native or chess.js import, so C5 can copy it to the backend
unchanged together with `src/logic/boardGeometry.ts`, its only import). chess.js is 8 x 8 only, so nothing of the 8 x 8 engine is reused; the board geometry of C0 is
(square names `a1`..`j8`). Nothing else changes: no `GameVariant`, no screen, no piece art, no backend. Because no menu, bot, online room, analysis, puzzle, PGN or history
code can reach the engine yet, it cannot interact with any other variant (Classic, 960, KotH, 3-check, Setup Chess, Fog of War, Giveaway, Atomic, Duck, Spell, Horde,
Crazyhouse, Racing Kings, Knightmate, 4 Player, 4P Giveaway, Chaturaji, Crazy Bughouse). From C2 on, Capablanca is mutually exclusive with all of them; combining it with
another variant is not planned.

## 2. Rules (source: Fairy-Stockfish)

The rules are EXACTLY those of Fairy-Stockfish's `capablanca` and `caparandom` variants, read in its source:
`src/variant.cpp`, functions `capablanca_variant()` and `caparandom_variant()`, at commit `4779441312a5ddfbee5e340ce46a6b95d23cd421` (2026-12-04):
https://github.com/fairy-stockfish/Fairy-Stockfish/blob/4779441312a5ddfbee5e340ce46a6b95d23cd421/src/variant.cpp
(`capablanca` is built on `chess_variant_base()`: every rule not listed below is the chess rule.)

- Board 10 files (a..j) x 8 ranks (`maxFile = FILE_J`, `maxRank = RANK_8`).
- Start position (`startFen`): `rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1`, i.e. White a1 R, b1 N, c1 A, d1 B, e1 Q, f1 K, g1 B, h1 C,
  i1 N, j1 R, pawns on rank 2; Black mirrored on ranks 8 / 7.
- Archbishop `a` = bishop + knight; chancellor `c` = rook + knight (`add_piece(ARCHBISHOP, 'a')`, `add_piece(CHANCELLOR, 'c')`). Both give check with either part.
- Castling (`castlingKingsideFile = FILE_I`, `castlingQueensideFile = FILE_C`): the king moves 3 squares, f1 -> i1 with the rook j1 -> h1, or f1 -> c1 with the rook
  a1 -> d1 (Black: f8 -> i8 / c8). Conditions as in chess: the king and that rook have not moved (the rook not captured either), every square between them and every square
  they land on is empty, the king is not in check, and no square the king passes or lands on is attacked. The rook may cross an attacked square (b1).
- Pawns: double step from the second rank, en passant right after it, promotion on the last rank to Q, R, B, N, A or C (`promotionPieceTypes` = A | C | Q | R | B | N).
- Checkmate wins; stalemate is a draw (chess base). 50-move rule, threefold repetition and insufficient material are the chess rules of the base: C1b.
- Move format of Fairy-Stockfish's UCI for this variant: from + to (+ promotion letter), castling as the king's move (`f1i1`, `f8c8`). The engine's `uci` field uses it.

### Capablanca Random Chess (CRC) - for C1b, NOT implemented in C1a

- Fairy-Stockfish: `caparandom` = `capablanca` with `chess960 = true` (same pieces, board and promotion). Castling then follows the Chess960 rule with the SAME end squares:
  the king ends on i / c and the rook next to it (h / d), whatever their start files; the squares between king and its end and rook and its end must be empty except for
  those two pieces, and the king may not be in check, pass or land on an attacked square (`Position::legal`, `src/position.cpp`: "After castling, the rook and king final
  positions are the same in Chess960 as they would be in standard chess"). A castling move that would leave the king in check through a rook that moved away (the 960 case)
  is illegal. FEN castling then uses the rook's file letter where KQkq would be ambiguous (`src/position.cpp`, Shredder / X-FEN style).
- The C1a engine already castles this generic way (rights store the rook's FILE) and reads file letters, so C1b adds the setups, the FEN letters and tests, not new castling code.
- Setup constraints: Fairy-Stockfish takes the start position from the FEN and does not generate CRC setups, so the constraints must come from another source. Could not be
  read in this session (en.wikipedia.org/wiki/Capablanca_random_chess and chessvariants.com were not reachable). The usually stated ones - both sides the same
  arrangement mirrored, the king between the two rooks, the bishops on squares of opposite colour, the queen and the archbishop on squares of opposite colour, no pawn
  undefended in the start position - are **UNPROVEN** here and must be read from a cited source before C1b implements them.

## 3. Engine (C1a)

`src/logic/capablanca/engine.ts` (re-exported by `index.ts`): squares are indexes 0..79 (`rankIndex * 10 + file`), the board an `Int8Array` of piece codes, legal moves by
pseudo-legal generation + make / unmake + "is my king attacked". API: `positionFromString` / `positionToString` (a minimal FEN: placement, side, castling, en passant,
counters; the full FEN is C1b), `legalMoves`, `findMove`, `applyMove` (immutable, refuses an illegal move), `isInCheck`, `gameStatus` (checkmate / stalemate / ongoing),
`perft`, `perftDivide`, `pieceAt`. The en-passant square is stored after every double step (Fairy-Stockfish writes it only when a capture is legal: different FEN text,
same moves; C1b settles the text).

## 4. Tests and perft references

- `src/logic/__tests__/capablancaEngine.test.ts`: every piece from centre / edge / corner, blocked sliders, knight-part jumps, castling both sides and each illegal case,
  rights lost, en passant (and the rank-pin case), promotion to all 6, pins, double check, mate, stalemate, the position text; plus positions and answers published in
  Fairy-Stockfish's `test.py` (same commit): `test_legal_moves`, `test_castling` (an exact 55-move list), `test_gives_check`.
- `src/logic/__tests__/capablancaPerft.test.ts` (~1 s):

  | Position | Depth | Nodes | Source |
  |---|---|---|---|
  | Capablanca start | 1 / 2 | 28 / 784 | by hand (no interaction possible in 2 plies) |
  | Capablanca start | 4 | 805128 | Fairy-Stockfish `tests/perft.sh` (commit above) |
  | Embassy start (same pieces) | 4 | 809539 | Fairy-Stockfish `tests/perft.sh` |
  | Janus start (`j` = archbishop) | 4 | 772074 | Fairy-Stockfish `tests/perft.sh` |

  No published perft of a TRICKY Capablanca position could be read (chessprogramming.org, talkchess.com and hgm.nubati.net were not reachable; Fairy-Stockfish publishes
  only start positions for 10 x 8). The tricky positions are therefore checked with invariants, not reference numbers: colour-flip symmetry at depth 3, make / unmake
  equal to the immutable `applyMove` at depth 2, divide sums, seeded random games through the position text. Depth 3 of the start (25228) is this engine's value, not a
  reference. A Fairy-Stockfish oracle (GPL-3.0, allowed in the app by K13 as a devDependency) was not added: building it here was not possible in this session; left for later.
- Deeper perft is opt-in, never in vitest / CI: `backend/node_modules/.bin/tsx scripts/capablanca-perft.ts 5 [position]`.
- Mutation check (CHECKLIST.md section 2, on a copy): 11 mutants (archbishop / chancellor without the knight part, no chancellor promotion, castling through an attacked
  square, castling in check, rook landing on the wrong side, rook capture keeping the right, en passant one move late, pawn attacks on the wrong rank, double step over a
  piece, rook path not checked): all killed.
