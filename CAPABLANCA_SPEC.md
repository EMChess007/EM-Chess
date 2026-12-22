# Capablanca chess (10 x 8): spec

Steps: C0 board geometry (done, PR #59) - C1a rules engine + classic Capablanca, proven by perft (done, PR #60) - **C1b Capablanca Random (CRC) + SAN / FEN /
results (command #76, sections 2, 5 - 8)** - C2 pieces + Local UI - C3 landscape - C4 bot - C5 backend (the engine is GENERATED into the backend by a sync script, like fourPlayer) - C6 online.

## 1. What changes, what is reused (CHECKLIST.md section 1)

C1a adds a self-contained rules engine in `src/logic/capablanca/` (pure TypeScript: no React, React Native or chess.js import, so C5 can copy it to the backend
unchanged together with `src/logic/boardGeometry.ts`, its only import). chess.js is 8 x 8 only, so nothing of the 8 x 8 engine is reused; the board geometry of C0 is
(square names `a1`..`j8`). Nothing else changes: no `GameVariant`, no screen, no piece art, no backend. Because no menu, bot, online room, analysis, puzzle, PGN or history
code can reach the engine yet, it cannot interact with any other variant (Classic, 960, KotH, 3-check, Setup Chess, Fog of War, Giveaway, Atomic, Duck, Spell, Horde,
Crazyhouse, Racing Kings, Knightmate, 4 Player, 4P Giveaway, Chaturaji, Crazy Bughouse). From C2 on, Capablanca is mutually exclusive with all of them; combining it with
another variant is not planned.

C1b (command #76) adds four more pure files in the same folder (`crc.ts`, `fen.ts`, `san.ts`, `result.ts`, still importing only the engine) and the castling text of
CRC in `engine.ts`. Reused: the C1a engine for every move. New: CRC setups, the full FEN, SAN, the game results. Still no `GameVariant`, screen, bot, PGN, history or
backend code reaches them, so the same "no interaction" holds. The existing app PGN / SAN code (chess.js) is untouched; Capablanca PGN import will use `sanToMove` (C2+).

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

### Capablanca Random Chess (CRC) - C1b (command #76), `src/logic/capablanca/crc.ts`

- Fairy-Stockfish: `caparandom` = `capablanca` with `chess960 = true` (same pieces, board and promotion). Castling then follows the Chess960 rule with the SAME end squares:
  the king ends on i / c and the rook next to it (h / d), whatever their start files; the squares between king and its end and rook and its end must be empty except for
  those two pieces, and the king may not be in check, pass or land on an attacked square (`Position::legal`, `src/position.cpp`: "After castling, the rook and king final
  positions are the same in Chess960 as they would be in standard chess"). A castling move whose rook shields the king (the rook is a "blocker" for the king,
  `Position::legal`) is illegal: the engine catches it by checking the final position. **PROVEN** (Fairy-Stockfish source, commit above).
- The C1a engine already castled this generic way. C1b added only the TEXT of a castling move: in CRC a castling move can share its from + to with a king step (king h1,
  rook j1: both "h1i1"), so a castling move carries `rookFrom`, `moveUci(move, 'caparandom')` writes it king takes rook ("h1j1", Fairy-Stockfish's UCI in chess960 mode),
  and `findMove` / `applyMove` read a text as the king step first, then classic castling, then king takes rook (a move OBJECT matches by kind too).
  `capablancaCrc.test.ts` proves king already on its castling square, rook already on its square, king b1 / c1 with rook a1, the shielding rook, passing an attacked
  square, the rook crossing one, a blocking piece.
- Setup rules: Fairy-Stockfish takes the start position from the FEN and does not generate CRC setups. Sources:

  | Rule | Status | Source |
  |---|---|---|
  | back rank = K, Q, A, C and two each of R, N, B; Black mirrors White | **PROVEN** | xboard CRC rules page, https://www.gnu.org/software/xboard/whats_new/rules/CRC.html (verified by the user in command #76; www.gnu.org did not resolve from this session, so it was not re-read here) |
  | the two bishops on squares of different colours | **PROVEN** | same page |
  | the king between the two rooks | **PROVEN** | same page |
  | castling: king to c / i toward an unmoved rook, rook to the king's other side, every square either travels through empty, king not in check on start or passed squares | **PROVEN** | same page, and Fairy-Stockfish (above) |
  | the queen and the archbishop on squares of different colours | **UNPROVEN**, not implemented | only a secondary source could be read: pychess-variants `server/fairy/caparandom.py` (commit f6ca03a35e9acc187db87b57724c77edec4abc20, AGPL-3.0, read only, nothing copied) builds this into its 48000 Scharnagl IDs |
  | every pawn protected in the start position; "bishops not adjacent" | **UNPROVEN**, not implemented | the same secondary source ("Scharnagl CRC IDs whose starting arrays satisfy the current CRC criteria: every pawn is protected and the bishops are not adjacent") |

  No primary source by Scharnagl could be read (www.chessbox.de, www.chessvariants.com, en.wikipedia.org, www.chessprogramming.org: not resolvable from this session).
  So C1b implements ONLY the verified minimum: **84000** setups (5 x 5 bishop squares x 56 rook-king-rook placements x 60 orders of Q, A, C, N, N). Adding the UNPROVEN
  constraints later only removes setups (it changes the count, the index scheme and the pinned seed values).
- API: `crcSetupProblem(setup)` (the reason a back rank is invalid, or null), `crcSetupFromIndex(0..83999)` / `crcIndexOfSetup(setup)` (a bijection, our own index
  scheme documented in crc.ts, not Scharnagl's numbering), `crcStartFen(setup)` (castling as rook files, "JAja" for the classic array), `isCrcStartFen(fen)`,
  `crcIndexFromSeed(seed)` / `crcSetupFromSeed(seed)`: a 32-bit seed -> xorshift32 (Marsaglia 2003; integer-only, the same on every device) with rejection of draws
  >= 2^32 - (2^32 mod 84000), so a uniformly random seed gives every setup with the same probability. The classic array is index 27928.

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

## 5. FEN (C1b, `src/logic/capablanca/fen.ts`)

Written exactly as Fairy-Stockfish's `Position::fen` (src/position.cpp, commit above): castling `K Q k q` for `capablanca`; for `caparandom` (chess960) ALWAYS the rook's
file letter, kingside before queenside, White before Black ("JAja"). The en-passant square is written only when a pawn of the side to move attacks it
(`Position::do_move`: no legality check, so a pinned pawn still counts). Reading (`parseCapablancaFen`) accepts both castling forms (K / Q = the outermost rook) and
drops an en-passant square Fairy-Stockfish's `Position::set` would drop (no attacking pawn, no double-stepped pawn in front, or the square / the pawn's start occupied).
`capablancaFen(pos, variant)`, `capablancaPositionKey(pos)` (placement, side, castling rights as files, kept ep square = the repetition identity). Reference:
test.py `get_fen("capablanca", CAPA) == CAPA`. Round trip over seeded random games of both variants in `capablancaFenSan.test.ts`.

## 6. SAN (C1b, `src/logic/capablanca/san.ts`)

Written exactly as Fairy-Stockfish's `SAN::move_to_san` (src/apiutil.h): piece letters K Q R B N A C (none for a pawn); a pawn capture gets its file; otherwise the other
pieces OF THE SAME TYPE with a legal move to the same square decide: none -> nothing, none on the file -> file, none on the rank -> rank, else the square; "x" for a
capture (en passant too); promotion "=Q/R/B/N/A/C"; castling "O-O" (the rook's side) / "O-O-O"; "+" for check, "#" for mate. `sanToMove` reads it back (also "0-0",
promotion without "=", "e.p.", "!" / "?", a superfluous disambiguation, a missing or wrong check mark) and returns null for no move or more than one. References:
test.py `get_san` (`e4`, `Ci3`); every legal move of 20+ positions round-trips with distinct SANs.

## 7. Results (C1b, `src/logic/capablanca/result.ts`)

`capablancaGameResult(history)` (every position from the start to now), in the order of Fairy-Stockfish's JavaScript `Board::result(claim_draw)` (src/ffishjs.cpp):
1. insufficient material for BOTH sides -> draw; 2. no legal move -> checkmate / stalemate (draw); 3. half-move clock >= 100 -> draw (`is_optional_game_end`:
rule50 > 2 * 50 - 1; a mate on the 100th half-move stays a mate); 4. the current position (`capablancaPositionKey`) seen 3 times -> draw (nFoldRule 3). The app will end
the game automatically on 3 and 4, as for its other variants.
`capablancaInsufficientMaterial(pos, color)` = `has_insufficient_material` (src/apiutil.h) worked out for capablanca: any pawn, rook, queen, archbishop or chancellor of
that side -> sufficient (A and C mate alone; a pawn can promote to them); bishops -> insufficient only if every bishop on the board stands on one square colour and no
other non-king piece exists; a knight -> insufficient only if it is the only non-king piece on the board; a bare king -> insufficient. Reference: test.py
`variant_positions["chess"]` replayed on 10 x 8, plus KA / KC / KP cases.

## 8. Mutation check (C1b)

`scripts/mutation/configs/capablanca-c1b.config.cjs` (on a copy, one chunk, ~30 s): 20 mutants over crc / fen / san / result / the castling text: all killed. The
first run had one survivor (no rejection sampling: a rejected draw happens about once in 90000 seeds); killed by a test with seed 74400, whose first draw is rejected.

## 9. Bot (C4, command #79, `src/logic/capablancaBot.ts`)

Stockfish plays 8 x 8 only, so the bot is our own search over the engine's legal moves (a small make / unmake kernel exported by `engine.ts`, `capablancaSearchBoard`;
no rule added). Negamax alpha-beta, iterative deepening, ordering = previous best, MVV-LVA captures, promotions, killers, checks (depth >= 2); +1 ply in check;
quiescence on captures and Q / C / A promotions (all evasions in check, delta pruning 200 cp). Evaluation: material P 100, N 300, B 325, R 500, A 825, C 875, Q 950
(OUR OWN TUNING, no published table) + simple piece-square terms. Mate = 100000 - ply; stalemate, 50-move (half-move >= 100) and any repetition of a game / search
position = 0. Levels `CAPABLANCA_BOT_LEVELS`: one row per ELO band (depth 1..6, node budget 1500..80000; rows below 1600 add score noise and a seeded random-move chance).
The screen (`CapablancaBotGame`, through `BotGameScreen`'s `capablanca` prop) runs the search in time-bounded slices (command #79b: `CAPABLANCA_BOT_SLICE_MS` = 12 ms
of work per timer tick, the clock read every `CAPABLANCA_BOT_SLICE_CHECK_NODES` = 8 positions), hard cap = the think time the clock allows, at most 2.5 s (then the
best move so far). Where a slice pauses never changes the move (a test pins it). Each move writes a Diagnostics line
`[capablanca-bot] runner <webview|js> elo .. depth .. nodes .. budget .. reached <yes|no> stop <budget|depth|mate|instant|clock|cap> think .. cap .. ms ..` plus ` roundtrip ms ..` (WebView) or ` slices .. busy ms ..` (JS runner; busy = time inside the slices; ms - busy = waiting for the next tick). The format has ONE formatter (`src/logic/capablancaBotLine.ts`) and ONE parser (`scripts/android/lib/capablancaBotLine.mjs`, read by `e2e.mjs` and the dom tests; `capablancaBotLine.test.ts` feeds it the real formatter's output, command #84b).

Speed on a phone (command #79b). The phone (Expo Go, Hermes, build a298353) searched ~1,000 positions a second, the VM 40-90k. Two causes:
- the WORK per position: Hermes has no JIT. V8 with `--jitless` is the closest stand-in we can run (`scripts/bench-capablanca-bot.ts`, opt-in, never in CI): 4.1k
  positions/s before, 8.0k after (with the JIT: 84k -> 150k), the same moves, node counts and depths on every bench position (its FINGERPRINT line). What changed:
  a move that cannot uncover a check (not a king move, not en passant, from a square not on a rank / file / diagonal of its own king, king not in check) skips the
  make / attacked / unmake legality test; make / unmake use a pool of undo records (no array copied per move); indexed loops instead of iterators; one generator
  per position instead of two; move ordering sorts in place (a stable insertion sort, the same order as before); a one-pass evaluation. Perft pins the move generator.
- the WAIT between slices: in RN 0.88 (bridgeless) on Android, `setTimeout(fn, 0)` fires only from the Choreographer frame callback (C++ TimerManager ->
  JavaTimerRegistry::createTimer -> JavaTimerManager.createTimer -> TimerFrameCallback.doFrame): at most one slice per frame. `setImmediate` is shimmed onto
  `queueMicrotask` there (Libraries/Core/setUpTimers.js) and would freeze touches and frames like one long loop; RN has no MessageChannel. A real task-queue yield
  exists (`scheduler` / `nativeRuntimeScheduler`), but `scheduler` is react-native's dependency, not ours: using it is a new dependency (not done). So the slice
  stays on the frame-paced setTimeout(0) and fills the frame (12 of 16.7 ms). The old fixed 150-position slice took ~120 ms of work on the phone (a frozen UI).

## 10. Captured pieces and material (command #79b, `src/logic/capablancaMaterial.ts`)

The Local and Bot games show, next to each player's clock, the opponent pieces that player took and "+N" for the side ahead: the classic vs-Bot screen's component
(`CapturedPieces`) and counting (`computeCapturedMaterial` + `materialValue`): only captures count; a promoted piece that is taken counts as the piece it became.
In landscape they sit in one row under the clocks (layout region `captured`, 20 dp, one line that scrolls sideways and follows the newest capture).
Point values: P 1, N 3, B 3, R 5, Q 9, **archbishop 7, chancellor 8**: OUR OWN CHOICE (the values `logic/analysis.ts` `PIECE_VALUES` already held), between the
rook and the queen, the chancellor above the archbishop as in the bot's own centipawns. No published table could be read from the session (the encyclopedia pages
on piece values were outside its network allowlist), so none is cited. Display points only: the bot evaluates with its own centipawns (section 9).
Mutation (on a copy, one chunk of 18 mutants, 180 s cap each): 16 killed; the two survivors - the check extension (`depth += 1` removed) and the stalemate
score (0 -> 50) - are KILLED since C6c (command #84) by hand-built positions in `capablancaBotC6c.test.ts` (a mate in 2 whose mate is quiet: 1.Rb7+ then Ra8#, seen at
depth 2 only through the extension; a lost side that forces stalemate with a rook sacrifice, score exactly 0): `scripts/mutation/configs/capablanca-c6c.config.cjs`,
8 mutants, 8 killed.

## 11. History, replay and PGN (C6c, command #84, `src/logic/capablancaPgn.ts`, `screens/CapablancaReplayScreen.tsx`)

A finished Local / Bot game is saved like every other variant (POST /games, or on the device for a guest) with `[Variant "Capablanca"]` / `[Variant "Caparandom"]`,
`[SetUp "1"]` + `[FEN]` for a CRC game (and for any start other than the classic array), SAN with A / C - the server's own format (backend `buildPgn` +
`variantPgnTag`; Online games come from the PGN the server stores). The history list names the variant; a tap opens the 10 x 8 replay (landscape, from the game's
start FEN, first / back / forward / last / flip). Import (`pgnImport.ts` `parseCapablancaImport`) reads such PGNs (also "Capablanca Random" / "CRC", comments,
NAGs, variations) through the engine's `sanToMove` and opens the same replay. The 8 x 8 analysis refuses them (`parsePgn`, `replayPgn`): no analysis for Capablanca yet.

Bot Diagnostics (C6c): the phone's "reached no" after 430-660 ms was the CLOCK: the screen's time cap is min(think time, 2500 ms) and a bullet think time is
300-1500 ms (`getBotThinkTimeMs`). The line now says `stop budget | depth | mate | instant | clock | cap`, the think time and the cap (`capablancaBotStopReason`).
