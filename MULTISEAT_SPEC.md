# Multi-seat chess on fused half-boards (3 players, then 5 and 6): spec (v1)

Status: **T0 = this text + the board geometry (`src/logic/multiSeat/geometry.ts`), command #85. T1 = the rules engine (`state.ts`, `moves.ts`, `game.ts`; section 12), command #87.
T2 = the drawn board and its touches, in a Diagnostics preview (section 13), command #88. T3 = the local 3-player game (section 14), command #89.
T4 = bots, and premoves against them (section 15), command #90. T5 = the server: engine mirror, rooms, queue, friend rooms, wire (section 16), command #92.
T6 = the online screens: queue, friend room, game, spectator, rejoin (section 17), command #93.
T7a = 5 and 6 Player Chess at one device (section 18), command #94. T7b = bots and premoves for 5 and 6 (section 19), command #96.**
The choices are in section 10, all decided: Q1-Q6 and Q8 (USER DECISION 2026-12-23), Q7 (USER DECISION 2026-12-28), Q9 (USER DECISION 2026-12-31). Written per CHECKLIST.md section 1 ("spec before code").

## 0. Summary

Each player owns half a chessboard (files a-h x ranks 1-4). The halves are fused around one centre point: 3 halves make a hexagon of 96 four-sided
cells, 5 make a decagon of 160, 6 a dodecagon of 192. Normal chess pieces and moves, all against all, **the last player standing wins**; an
eliminated player's pieces turn grey and stay as inert obstacles that can be captured. **New:** the board geometry and, in T1, a rules engine on it.
**Reused as ideas, not as code:** the turn-passing of our 4 Player Chess (mate is decided when the mated player's turn arrives:
`src/logic/fourPlayer/elimination.ts`). **Independent of everything else:** it is a mode of its own, combinable with no other variant (960, Fog, Duck,
4 Player, Chaturaji, Bughouse...), and it has no points. Until the game screens (T3) only the Diagnostics preview uses it: no `GameVariant`, no menu entry.

**User decisions (2026-12-22):** fused half-boards; last player standing wins; eliminated pieces grey, inert, capturable; first 3 players, then 5 and 6.
**User decisions (2026-12-23):** every proposal of section 10 except Q7; each is marked "USER DECISION 2026-12-23" where its rule stands.
**User decisions (2026-12-28):** Q7, and one Play card "Multi Player Variations" for 3, 5 and 6 Player Chess (section 18).

## 1. Sources

There is no official rule set: "three-player chess" is a family of games. Marks used below: **SOURCE [n]** = a source says it;
**HOUSE** = what our 4 Player Chess already does (file named); **USER** = decided above; **USER DECISION** (with date and question) = decided in section 10;
**OUR CHOICE** = nothing binding exists, we choose.

| # | Source | What it settles |
|---|---|---|
| S1 | [Wikipedia: Three-player chess](https://en.wikipedia.org/wiki/Three-player_chess) | A family of variants. One 96-cell game: kings are captured, the last king left wins, an eliminated player's pieces stay and may be captured. |
| S2 | [Chess Variant Pages: Yalta](https://www.chessvariants.com/multiplayer.dir/yalta.html) | The queen stands left of the king. Pawns (only when capturing), bishops and queens **choose their path** when they pass the centre. Rule disputes are settled by a vote of the players, i.e. the rest is open. |
| S3 | [3Chess: rules](https://3-chess.com/rules) | Through the centre a player chooses the path **along the same tile colour**. Checkmate eliminates and the game goes on until one king remains. Stalemate: with three players left the turn is skipped, with two left the game is a draw. |
| S4 | [Wikipedia: Three-man chess](https://en.wikipedia.org/wiki/Three-man_chess) (G. R. Dekle Sr., 1984) | Same 96-cell board, other rules: only a (2,1) leap for the knight; a bishop **changes** colour at the centre; the first checkmate wins. |
| S5 | Green Chess: [the board and the pieces](https://zoldsakk.hu/en/rules.php?v=three-player), [the general three-player rules](https://zoldsakk.hu/en/rules.php?type=three-player) (Uray M. János, 2013) | **Our main source: the only complete, exact description of movement.** Rook: leaves a cell on the side opposite to where it entered. Bishop: through the opposite corner, always on its colour; at the centre it chooses between two diagonals. King: like the queen, one cell; never straight through the centre to the opposite-coloured cell. Knight: 1 + 2 **or** 2 + 1, which may differ near the centre and give more than eight cells. Pawn: away from its own base; two options when it captures through the centre. Its diagram has a dark a1 and the queen on d1 for all three. It is forbidden to move into check from **any** player, whoever is next. Mate is judged when that player's turn arrives. En passant only on the very next move. 50-move rule = fifty **rounds**. It differs from us in: the first mate ends the game; the turn goes counter-clockwise; a king left open to the player who moves next is captured (Q8). |
| S6 | [Tri-chess](https://en.wikipedia.org/wiki/Tri-chess) | Another tradition: the mated player's pieces go to the player who mated. |

**How they were read.** S5 was read in full, diagrams included. S1-S4 and S6 could not be opened from the session (network policy): what the table says
about them comes from web-search extracts, not from the full pages.

Names: "Yalta" and "Three-man chess" are other people's games, cited as sources only. Ours is called by a plain description ("3 Player Chess").

## 2. The board

- **Seats** 0 .. N-1, clockwise on the screen; seat 0 at the bottom. The next seat clockwise sits on your **left** (seat s+1), the previous one on your
  **right** (seat s-1), modulo N. OUR CHOICE (the same turn direction as HOUSE).
- **Cells**: seat number + file a-h (the owner's left to right) + rank 1-4 (the owner's back rank to the seam): `0a1` ... `2h4`. The name belongs to the
  half the cell is in, whoever stands there. OUR CHOICE.
- **Shape**: a regular polygon with 2N corners. A player's back rank is every second side. A half is two 4 x 4 quadrilaterals: files a-d (left) and
  files e-h (right), meeting along the line between the d- and the e-file, which runs from the middle of the back rank to the centre. SOURCE S1, S4 for N = 3.
- **Colours**: a1 is dark in every half, h1 light; cells with a common edge always differ. (2N cells meet at the centre: an even number, so this works for every N.)
- **Seams** (rank 4 against rank 4). The half is bent at the centre, so it touches both neighbours:

| Your cell | touches, over the seam | Your cell | touches, over the seam |
|---|---|---|---|
| a4 | left neighbour's h4 | e4 | right neighbour's d4 |
| b4 | left neighbour's g4 | f4 | right neighbour's c4 |
| c4 | left neighbour's f4 | g4 | right neighbour's b4 |
| d4 | left neighbour's e4 | h4 | right neighbour's a4 |

- **The centre** is a point, not a cell. The 2N cells d4 and e4 meet there. With N = 5 or 6 a half has common edges only with its two neighbours; the
  other halves are reached through the centre.
- **Self-check**: the same construction with N = 2 is exactly the ordinary 8 x 8 board (tested), so every rule below is ordinary chess away from the centre.

## 3. Lines and moves

A direction is given in the frame of the cell's owner; crossing a seam turns it by 180 degrees (your "forward" is the neighbour's "back").

1. **Rook lines** leave a cell through the edge opposite to the one they entered. They never pass through the centre point and **never branch**. Files a-d
   run into the left neighbour's file h, g, f, e down to its rank 1; files e-h into the right neighbour's d, c, b, a. Ranks stay inside their half.
   SOURCE S5.
2. **Bishop lines** leave a cell through the corner opposite to the one they entered. At every corner except the centre there is exactly one way on. SOURCE S5.
3. **A bishop line through the centre branches.** It arrives on d4 (from a1-b2-c3) or on e4 (from h1-g2-f3) and goes on in **every other half, on the
   same colour**: from `0d4` to the d4 of any other seat and then c3, b2, a1 there; from `0e4` to any other e4 and then f3, g2, h1. The player picks the
   branch; each branch is a separate line for blocking, checks and pins. The same holds for every **diagonal** move that reaches a branching point: the
   bishop, the queen moving diagonally, the capturing pawn (rule 9). SOURCE S2, S3, S5 (for N = 3 this is exactly "two paths, same colour"; for N = 5
   and 6 there are 4 and 5 branches). S4 differs (colour changes). USER DECISION 2026-12-23 (Q1), for every N.
4. **Queen** = rook lines + bishop lines: her diagonal moves branch as in rule 3. SOURCE S2, S5. **"Same colour" is a property of diagonal moves
   only:** the queen's **orthogonal** moves follow the rook rule (rule 1) through the centre, with no choice of branch, and change colour cell by cell
   as usual. USER DECISION 2026-12-23 (Q1).
5. Two centre cells of **different** colour that are not side by side (3 players: `0d4` and `2e4`) touch only at the point. They are **not adjacent**:
   no king, queen or bishop moves between them. SOURCE S5 for N = 3; the same rule for 5 and 6 is OUR CHOICE.
6. **King**: one step along any rook or bishop line, including through the centre (from `0d4` to every other d4). SOURCE S5.
7. **Knight**: two steps along a rook line and then one step to the side, **or** one step and then two to the side; the cells in between do not matter. On an
   ordinary board both ways end on the same cell; near the centre they may not, and **both** ends are legal. So a knight on d3, e3, c4 or f4 has 9
   targets and one on d4 or e4 has 10. A knight always changes colour. SOURCE S5 (S4 says only "a (2,1) leap"). Taking both
   ways is also what makes the move reversible: if A reaches B, B reaches A.

**Pawns**

8. Direction: away from the owner's back rank. In its own half a pawn goes up the ranks (2 -> 4), over the seam as in the table of section 2, and in the other half
   **down** the ranks (4 -> 1). It never turns back, and it moves straight on: it has no choice at the centre. SOURCE S5, S2.
9. Captures: one step along the two forward bishop lines. From d4 and e4 one of the two goes through the centre and branches, so there the pawn chooses
   among all the other halves (3 players: `0d4` captures on `1f4`, `1d4`, `2d4`). SOURCE S2, S5.
10. Double step from its own rank 2 if both cells are empty. SOURCE S5 (as in chess).
11. **En passant**: only on the very next move of the game (the next player, whoever it is), by an enemy pawn that could capture on the skipped cell (always
    a rank-3 cell). So only the player who moves immediately after the double step may take en passant. SOURCE S5 ("on the very next move"), and HOUSE
    (`fourPlayer/moves.ts`). USER DECISION 2026-12-23 (Q6).
12. **Promotion** on rank 1 of **any** other half (always the sixth cell forward from rank 2), to queen, rook, bishop or knight, the player's choice. SOURCE S5
    ("to one of the opponents' bases"); that the half of an eliminated player counts too is OUR CHOICE.

**Start position**: a1-h1 = R N B Q K B N R in every half, pawns on rank 2. Every player has the queen on d1 and the king on e1, each in their own half
(the queen left of the king): SOURCE S2, S5 (diagram), USER DECISION 2026-12-23 (Q4). The board is the same for every
seat, so all queens start on light cells and every d-file runs into the **left neighbour's king file** (unlike the 8 x 8 board, where queens face each other).

**Castling**: as in chess (SOURCE S5), inside rank 1: king e1 to g1 or c1, rook h1 to f1 or a1 to d1; neither has moved, nothing in between, the king not in check
and not passing or landing on a cell attacked by **any** active opponent.

## 4. Reference lists for 3 seats (the tests contain the same lists as literals)

`fR` = forwardRight and so on; `|` separates the branches of one line.

| Cell | Rook lines | Bishop lines | Knight |
|---|---|---|---|
| `0a1` corner | f: 0a2 0a3 0a4 1h4 1h3 1h2 1h1; r: 0b1 .. 0h1 | fR: 0b2 0c3 0d4 then 1d4 1c3 1b2 1a1 \| 2d4 2c3 2b2 2a1 | 0c2 0b3 |
| `0a4` seam | f: 1h4 1h3 1h2 1h1; r: 0b4 .. 0h4; b: 0a3 0a2 0a1 | fR: 1g4 1f3 1e2 1d1; bR: 0b3 0c2 0d1 | 0b2 0c3 1f4 1g3 |
| `0h4` seam | f: 2a4 2a3 2a2 2a1; b: 0h3 0h2 0h1; l: 0g4 .. 0a4 | bL: 0g3 0f2 0e1; fL: 2b4 2c3 2d2 2e1 | 0g2 0f3 2c4 2b3 |
| `0c4` seam | f: 1f4 1f3 1f2 1f1; r: 0d4 .. 0h4; b: 0c3 0c2 0c1; l: 0b4 0a4 | fR: 1e4 1d3 1c2 1b1; bR: 0d3 0e2 0f1; bL: 0b3 0a2; fL: 1g4 1h3 | 0b2 0d2 0a3 0e3 1e3 1g3 1d4 1h4 **2d4** |
| `0d4` centre | f: 1e4 1e3 1e2 1e1; r: 0e4 .. 0h4; b: 0d3 0d2 0d1; l: 0c4 0b4 0a4 | fR: 1d4 1c3 1b2 1a1 \| 2d4 2c3 2b2 2a1; bR: 0e3 0f2 0g1; bL: 0c3 0b2 0a1; fL: 1f4 1g3 1h2 | 0c2 0e2 0b3 0f3 1d3 1f3 1c4 1g4 2d3 2c4 |
| `0e4` centre | f: 2d4 2d3 2d2 2d1; r: 0f4 0g4 0h4; b: 0e3 0e2 0e1; l: 0d4 .. 0a4 | fR: 2c4 2b3 2a2; bR: 0f3 0g2 0h1; bL: 0d3 0c2 0b1; fL: 1e4 1f3 1g2 1h1 \| 2e4 2f3 2g2 2h1 | 0d2 0f2 0c3 0g3 1e3 1f4 2c3 2e3 2b4 2f4 |
| `0d3` | f: 0d4 1e4 1e3 1e2 1e1; r: 0e3 .. 0h3; b: 0d2 0d1; l: 0c3 0b3 0a3 | fR: 0e4 2c4 2b3 2a2; bR: 0e2 0f1; bL: 0c2 0b1; fL: 0c4 1g4 1h3 | 0c1 0e1 0b2 0f2 0b4 0f4 1d4 1f4 **2d4** |

King on `0d4`: 0c3 0d3 0e3 0c4 0e4 1d4 1e4 1f4 2d4 (nine cells).

## 5. Turns, check, mate

1. Turn order: clockwise, seat 0 first, eliminated seats skipped. HOUSE (S5 goes counter-clockwise; we keep one direction in the whole app).
2. **Check**: a king attacked by a piece of any **active** opponent. Grey pieces attack nothing. A move is illegal if it leaves the mover's own king attacked by
   anyone; leaving or putting **another** king in check is always legal. SOURCE S5, HOUSE.
3. **A living king is never captured**, not even when seat 0's move opens seat 2's king to seat 1, who moves before seat 2 can answer: seat 1 may add to the attack, and
   seat 2 answers it at its own turn (mate if it cannot). HOUSE (`fourPlayer/moves.ts`, `isCapturable`: "a king can never be captured"). S5 lets
   seat 1 win at once; S1 captures kings. USER DECISION 2026-12-23 (Q8). (A **grey** king is not a living king: section 6.)
4. **Mate and stalemate are decided only when that player's turn arrives** (SOURCE S5; HOUSE: `fourPlayer/elimination.ts`, header; FOUR_PLAYER_GIVEAWAY_SPEC.md lists it as the
   part Giveaway replaces). In between, the others may dissolve the mate by capturing or blocking, or by being eliminated themselves (their checks end).
   Players are looked at one at a time, in turn order.
5. **Checkmated** (in check, no legal move): eliminated on the spot; that uses up the turn. USER, S1, S3.
6. **Stalemated** (not in check, no legal move): with 3 or more active players the turn is **passed**, the player stays in the game and plays again on a
   later turn when a legal move exists; with 2 left the game is a **draw** between them. SOURCE S3, USER DECISION 2026-12-23 (Q2). This differs from HOUSE
   (4 Player eliminates the stalemated player but pays 20 points; here there are no points to pay).

## 6. Elimination

- Causes: checkmate, resignation, time out. All three do the same thing. USER for mate; for the other two the command says "also grey".
- **All** pieces of the player, the king included, turn grey at once: they do not move, attack, check or defend; they block lines and can be captured by anyone.
  Unlike 4 Player Chess **no king keeps walking** after a resignation or time out. USER ("inert").
- The grey **king** is captured like any other grey piece (S1: the pieces of an eliminated player may be captured). USER DECISION 2026-12-23 (Q3).
- Resigning is possible at any moment, also out of turn. A resignation or time out never credits anyone. HOUSE.
- An eliminated player's castling rights vanish; a pending en passant capture of its pawn stays possible for its one move. HOUSE.

## 7. The end of the game

1. **One active player left: that player wins.** The others are ranked by elimination, the last eliminated is second. USER; ranking OUR CHOICE.
2. With **two** left the game simply goes on with the same rules (grey pieces stay on the board); it is not a new game and gives no bonus.
3. **Draws end the game for all active players, who share the first place** (the eliminated keep their places). The draws are threefold repetition,
   50 full rounds without a capture or a pawn move, and kings only: USER DECISION 2026-12-23 (Q5). SOURCE S5 for "draws as in chess, shared, fifty
   **rounds**"; it has no eliminated players. The details below, and the case "everybody stalemated", are how this spec applies it:
   - *Threefold repetition*, automatic: the same cells (grey pieces included), the same active seats, the same player to move, the same castling and usable en passant rights.
   - *50 moves*: 50 rounds without a pawn move, a capture (grey pieces count) or an elimination, i.e. 50 x (number of active players) turns; a pass counts as a turn.
     (The restart on an elimination is part of the Q5 proposal as this spec applies it; the short wording of the decision names captures and pawn moves.)
   - *Dead position*: every active player has a bare king. HOUSE (`isDeadPosition`). King + bishop or knight is **not** declared dead: other pieces and grey obstacles can help a mate.
   - *Everybody stalemated*: all active players pass one after the other.
   - *Stalemate with two players left* (section 5.6).
4. No draw offers between three players in the first version. OUR CHOICE.
5. **Online, only bots left: the game ends at once** and they share first place: USER DECISION 2026-12-31 (Q9). The server decides it (section 16), the engine only writes the result (`endWithOnlyBots`, reason `onlyBots`); a game at one
   device is not touched by it: there the bots play on (section 15).

## 8. Geometry module (built in T0)

`geometryForSeats(3 | 5 | 6)` returns, per cell, the neighbours by direction, the rook and bishop rays (one ray per branch), knight and king targets, and the four corners
of the drawn cell in unit space (centre = (0, 0), board corners at distance 1, y down, seat 0 at the bottom). It has no imports, so a later step can mirror it to the
backend. For T1: the branches of one direction share their first cells, so **a move generator must drop duplicate targets**; a pawn's "forward" is the neighbour `forward` in its owner's
half and `back` in every other half (captures likewise).

Proof (`src/logic/__tests__/multiSeatGeometry.test.ts`): the literal lists of section 4; the lines against the drawn polygons (common edges, common corners, "leave opposite to where
you came in"); the mobility counts of the S5 diagrams (rook always 14, knight up to 10, king 9 at the centre); N = 2 against plain 8 x 8 arithmetic; symmetry of every relation; N-fold rotation; convex, non-overlapping cells that fill the board, for every N.

**A warning for 5 and 6 players: the cells are narrow.** On a board 360 dp wide a back-rank cell is about 22 x 39 dp with 3 players, but only 14 dp wide with 5 and 12 dp with 6 (a
phone's comfortable touch target is about 48 dp; our 4 Player board of 14 columns has cells of about 26 dp). 5 and 6 players will need zoom or another drawing of the same
cells. The rules do not depend on the drawing, so this does not touch T1. -> Q7 (landscape and zoom: section 18)

## 9. Test positions for T1 (each becomes a named test)

1. A bishop on `0b2` with an empty diagonal attacks `1a1` and `2a1`; a piece on `1d4` blocks only the branch into half 1; a piece on `0d4` blocks both.
2. A pawn on `0d4` may capture on `1f4`, `1d4`, `2d4` and moves only to `1e4`; from `1e4` it moves to `1e3` and captures on `1d3`, `1f3`.
3. Seat 1 plays d2-d4 past seat 0's pawn on `1e4`: seat 0 may capture on `1d3` only if it moves immediately after seat 1.
4. Seat 0 mates seat 2; seat 1 captures the checking piece before seat 2's turn: nobody is eliminated.
5. Seat 2 is in check only from seat 1; seat 1 resigns: the check is gone, seat 1's pieces are grey.
6. A piece pinned by a queen of a player who is then mated is free again.
7. Stalemate with three active players: pass; the same position with two: draw.
8. A grey rook next to a king gives no check, blocks a file and can be captured, also by the king if the cell is not attacked by an active player.
9. Seat 0 moves a piece away and opens a line from seat 1's rook to seat 2's king: legal; seat 1 cannot capture the king; seat 2 must answer the check.

## 10. Decisions

| # | Question | Answer | Status | Not chosen / alternatives |
|---|---|---|---|---|
| Q1 | A bishop, a queen moving diagonally or a capturing pawn at the centre | Continues into any other half, chosen by the mover (3 players: either of the two; 5: any of 4; 6: any of 5), always on the same colour. "Same colour" holds for diagonal moves only: the queen's orthogonal moves follow the rook rule and change colour as usual. | USER DECISION 2026-12-23 | (a) with 5 / 6 players only the 2 nearest same-colour paths; (b) Dekle: the bishop changes colour at the centre |
| Q2 | A stalemated player | With 3 or more active players: the turn is skipped, the player plays again when a move exists. With 2 left: draw. | USER DECISION 2026-12-23 | (a) eliminated, as in our 4 Player; (b) the whole game is a draw |
| Q3 | The grey king | Captured like any grey piece. | USER DECISION 2026-12-23 | Stays for ever as a wall |
| Q4 | King and queen at the start | Queen d1, king e1 for every player, each in their own half. | USER DECISION 2026-12-23 | King d1, queen e1 for everybody |
| Q5 | Draws | Threefold repetition, 50 full rounds without a capture or a pawn move, or kings only: the players still active share first place. | USER DECISION 2026-12-23 | (a) only a move limit, as in 4 Player; (b) all three share, the eliminated too |
| Q6 | En passant | Only the player who moves immediately after the double step, as in our 4 Player. | USER DECISION 2026-12-23 | Every opponent may do it until the pawn's owner moves again |
| Q7 | 5 and 6 players on a phone (not needed for T1) | Played in LANDSCAPE with ZOOM: the board fills the height, clocks / seat cards / move list in a side panel, pinch to zoom and drag to pan, taps right at any zoom, a button for the whole board. 3 players stay in portrait. | USER DECISION 2026-12-28 | A stretched, not regular drawing; tablet / web only |
| Q8 | A third player's move exposes a king, and the attacker moves before its owner | The king is not captured; its owner must answer the check on their turn (mate if they cannot), as in our 4 Player (`isCapturable`: "a king can never be captured"). | USER DECISION 2026-12-23 | The attacker captures the king and its owner is eliminated on the spot (Green Chess) |
| Q9 | ONLINE, 3 / 5 / 6 players: no human seat is active any more (resigned, timed out, abandoned or mated) and bots still are | The game ends at once. The bots that are still active share first place (the words of Q5), the others keep the order they went out in. One bot left has simply won (section 7.1). | USER DECISION 2026-12-31 | The bots play on to the end for whoever watches (as built in T7c) |

## 11. Steps after T0 (a proposal; each is its own command)

T1 rules engine (done, command #87: generic in the number of seats, proven on 3). T2 the board and its touches (done, command #88: section 13). T3 the local game with arrows (done, command #89: section 14). T4 bots, with premoves against them (done, command #90: section 15). T5 the server (done, command #92: section 16). T6 the online screens, premoves there too (done, command #93: section 17). T7a 5 and 6 seats: the engine proven on them, the local game (done, command #94: section 18). T7b bots and premoves for 5 and 6 (done, command #96: section 19). Then 5 and 6 online.

## 12. The engine (built in T1)

`src/logic/multiSeat/`: `state.ts` (state, start, position string), `moves.ts` (moves, attacks, castling, move string), `game.ts` (turns, elimination, results), `index.ts`. No import from outside
the folder, plain-JSON immutable state, so T4 can mirror it unchanged. `startGame(3)`, `legalMoves`, `findMove(state, text)`, `playMove`, `removeSeat(state, seat, 'resignation' | 'timeout')`.

- **Move string**: `0d2-0d4`; promotion `1b2-1b1=Q`; castling is the king's move, `0e1-0g1`. The branch taken at the centre is the half of the target cell (`0b2-1c3` or `0b2-2c3`):
  a piece reaches a cell by one route only (tested in T0), so from + to is never ambiguous.
- **Position string** (like a FEN): `<placement> <turn> <castling> <ep> <eliminated> <quiet>`. Halves of seat 0, 1, 2 separated by `|`, ranks 4 to 1 by `/`, files a-h by `,`: a piece is its owner
  and its letter (`0K`), a number is that many empty cells. Castling by corner (`0a0h1a`), the skipped cell (`1d3`), the eliminated in order with the cause (`2m1r`; m = mate, r = resigned,
  t = time), turns since the last pawn move, capture or elimination. `-` = none. Each position has one spelling. Like a FEN it does not hold the repetition history.
- **How two rules of the spec are applied.** (1) En passant waits for the next *move*: when the next player is stalemated (passes), is mated or resigns instead of moving, the one after may
  capture (section 3.11 "the player who moves immediately after"; HOUSE does the same). Nobody captures their own pawn that way. (2) When several ends fall together: mate, then stalemate with
  two left, then threefold, then the 50 rounds.
- **Two seats** exist for the tests only: ordinary chess, so there seat 1's king starts on its own d1 (= e8). Q4 holds for every real game.
- **Proof**: with 2 seats equal to chess.js at every ply of seeded random games and to the published perft numbers (`multiSeatOracle.test.ts`); with 3, 5 and 6 seats equal to a second, naive
  generator, unchanged by turning the board, and every position of section 9 (`multiSeatRules.test.ts`). Perft from the start with 3 seats: 20 / 400 / 8000 / 178080.
  Mutants: `scripts/mutation/configs/multiseat-t1-engine.config.cjs`.

## 13. The board on the screen (built in T2)

More > Diagnostics > **Multi-player boards** (`MultiSeatPreviewScreen`): one person plays all the seats of a board of 3, 5 or 6 on the real engine; "View as seat", the engine's move strings, Reset, and positions
(Start, Centre = a branching bishop; with 3 players also Promotion and Mate in 1 = grey pieces). Not a game: no clock, no bot, nothing is saved.

- **One source of truth.** `src/logic/multiSeatBoardView.ts` (pure; outside `multiSeat/`, which goes to the backend) turns the T0 polygons for the seat at the bottom and scales them to dp. The board
  draws `cells[cell].points` and `cellAtPoint` tests the same points. A point on a shared edge belongs to exactly one of the cells that share it; outside the board there is no cell.
- **`MultiSeatBoard`** (3, 5 and 6 seats): a piece stands on the cell's centroid, as wide as the largest circle around it inside the cell. Every piece theme and board theme; grey pieces, last move, selection,
  legal-target dots and rings, a ring on every checked king of a seat still in the game. Seat colours: Red, Blue, Yellow, Green (as in 4 Player), Purple, Cyan (section 18).
- **Touch** (`useCellTouches`, on `logic/boardTouches.ts`): tap + tap, or drag. The start of a touch is read in the board's own frame, the rest is how far the finger moved (CHECKLIST 12). Only a touch that
  begins on a piece that can move is kept from the scroll view. In a browser the click that follows a finger's tap is suppressed: it cancelled the promotion picker that the tap had just opened.
- **The branch at the centre is the target cell**, with no extra question: two branches never end on the same cell (`multiSeatGeometry.test.ts`, "one route only"). Only promotions share both ends: the picker.
- **Cell sizes, 3 players, portrait** (diameter of the circle in a cell; a comfortable target is 48 dp): on a 393 dp wide phone 24 - 25 dp on the back rank, 34 at the centre; the smallest cell (a1 / h1) is 24.3 at 393,
  22.2 at 360, 19.7 at 320. The drag, with the cell under the finger lit, is the answer to that. 5 seats: 14.9 dp, 6 seats: 13.4 dp at 393, too small to play on: section 18.
- **Proof**: `multiSeatBoardView.test.ts` (every cell, every rotation, 3 / 5 / 6 seats), `multiSeatPreview.dom.test.tsx` (fingers placed on the polygons as drawn), matrix screen `multi-seat-preview`.

## 14. The local game (built in T3)

Play > card "Multi Player Variations" ("3 Player Variations" until command #94) > **3 Player Chess** > who plays each seat (`MultiSeatSetupScreen`) > the shared time-control picker > the game (`MultiSeatGameScreen`). One way in and one game screen for every
mix of humans and bots, as for 4 Player Chess (command #91). The setup is `components/SeatSetup.tsx`, shared with the 4 Player games: a card per seat, Human or a bot of the roster, any number of seats (5 and 6 later),
at least one human. The choice is a `MultiSeatSetup`: one controller per seat (`logic/multiSeatSetup.ts`), no "mode". A mode of its own, not a `GameVariant`: it
combines with no variant, and no Online, Challenge, Tournament or Spectate picker knows it (`multiSeatWiring.test.ts` pins each file). Not saved, not restored and not rated, like the local 4 Player game.

- **One immutable `LocalGame`** (`logic/multiSeatGame.ts`): the engine's state, the clocks, the last move, the log, and the earlier moments for Undo. No rule lives there: who is out and who won is the engine's answer.
- **Clocks** (`logic/multiSeatClock.ts`, `useMultiSeatClock`): the time each seat had at an instant; the time left now is computed, so a tick renders only the clock texts. A seat at 0:00.0 is out. "No time limit" and
  the Daily controls run no clock, as in every local game.
- **Undo** goes back to before the last move or resignation, clocks included. A flag fall has no step of its own (it would fall again at once): Undo then takes back the move before it. After the end: Rematch.
- **Resign** asks which seat: anybody may, at any moment (section 6). Draws are the engine's (section 7); there is no draw offer.
- **The view.** One human: that seat is always at the bottom, and there is nothing to turn. Several: the board turns to the human to move, and while bots play to the next human (`humanToPlay`). "Auto-turn" switches
  that off (kept for the next game); then "Rotate" turns the board by hand.
- **Seat cards**: time, material still on the board (1, 3, 3, 5, 9), captured pieces in their owner's colour (grey if the owner was already out), and one of: to move, waiting, in check, "stalemated: skips", "eliminated: ...".
- **Arrows and marked cells** (`enableAnnotations`; off in the preview): the app's gesture. Hold a finger still for 0.4 s, then drag = an arrow; back on the same cell = the cell is marked. A finger that moves off at once
  drags the piece, as before. Kept as cells, drawn straight between centroids through the current rotation. Cleared by a move, Undo or a new game; not by a turn, a skip, an elimination or a turned board.
- **Cell sizes** are section 13's: the board has the same width in the game.
- **Proof**: `multiSeatGame.test.ts`, `multiSeatLocal.dom.test.tsx` (a 14-move game from the start to a winner, played by fingers on the drawn cells), `annotationLifecycle.test.ts`, matrix screens `game-three-player` and
  `rules-three-player`. The local game has no `android-e2e` scenario: on a phone it is a manual check (the same board is played by touch in `threePlayerBots`, section 15).

## 15. Bots and premoves (built in T4)

Any seat of section 14's setup may be a bot (default: you are Red, two 1200 bots). Without a bot no WebView is mounted.

- **The search** (`multiSeat/bot.ts`, pure, any number of seats) is a **best-reply search**: between two moves of the bot only ONE opponent moves, the one whose move hurts it most. Why this one: it is a
  two-sided tree, so ordinary alpha-beta cuts it, and the bot sees its own next move at depth 3 instead of N + 1. Paranoid search (everybody against me) pays a ply per opponent and plays too timidly;
  max^n (everybody for themselves) can hardly prune. The price: two opponents' moves that hurt only together are not seen. With one opponent left it is plain alpha-beta.
- **What it values**: material and small terms for the centre, advanced pawns and a king that stays home until few pieces are left; opponents' material counts 0.7 while there are several, and an elimination is
  worth 2000. Grey pieces count nothing. The end of the game (last standing, stalemate Q2, threefold, 50 rounds Q5) is the engine's answer, not a second rule. Of what a root move gains at once, 1/50 is
  added, so a queen or a mate that "will still be there" is taken now.
- **Levels** are the app's bots by ELO, each with a depth and a NODE budget (1,500 at 400 to 80,000 from 2800), never a clock; weak ones add seeded noise and now and then a random move. `MULTI_SEAT_BOT_LEVELS`. The same table serves 3, 5 and 6 seats (measured: section 19).
- **Where it runs**: a hidden WebView with the generated bundle (`multiSeatBotProtocol.ts`, generator `scripts/generate-multi-seat-bot-bundle.mjs`, `--check` in the tests), one for all bots of the
  game; the in-app JS runner when it cannot answer. The Capablanca bot and this one share the page, the client, the bridge and the sliced runner (`engine/botWebView*.ts`, `createBotBridge.tsx`). After any change
  in `src/logic/multiSeat/` run the generator.
- **Pace**: the app's think time from the bot's own clock, at most 2.5 s a move. The search never gets longer than that; a move found sooner waits.
- **Diagnostics**: `[multi-seat-bot] runner webview|js seat N elo N depth N nodes N budget N reached yes|no stop X think N cap N ms N ...`; one formatter (`multiSeatBotLine.ts`), one parser (`scripts/android/lib/`).
- **Premoves** (`multiSeatPremove.ts` + the shared `usePremove`): the human at the bottom, by tap-tap or drag while a bot is to move; one at a time, a new one replaces it, "Cancel" drops it. The squares are blue. Nothing is
  judged when it is queued (a promotion only asks for its piece): it is played on your turn if it is legal then, else dropped with the app's sentence. Your elimination, the end, Undo and New Game drop it.
- **Undo** goes back to the last turn of a human, over the bots' moves. Only humans can resign. If you resign or are mated the bots play on.
- **Not saved, not rated**, like the local game. No backend, nothing online.
- **Proof**: `multiSeatBot`, `multiSeatBotBundle`, `multiSeatBotLine`, `multiSeatSetup`, `multiSeatCells` (`.test.ts`), `multiSeatMixed.dom.test.tsx`, the emulator scenario `threePlayerBots` (large-touch), matrix screens
  `setup-three-player` and `game-three-player-bots`.

## 16. The server (built in T5)

USER RULE 2026-12-25: every multi-seat variant follows the 4 Player pattern. This section says what is the same and lists every difference; for the rest FOUR_PLAYER_ONLINE_SPEC.md holds. The app's side is section 17.

- **Engine.** The server plays the app's own files, copied by `npm run sync:multiseat` in the backend from `src/logic/multiSeat/MIRRORED_TO_BACKEND.json` (geometry, state, moves, game, bot, and the wire contract); its
  CI fails when a copy is old. The server alone judges moves, results and clocks.
- **Protocol** (`src/logic/multiSeatWire.ts`): 13 `multi_*` events from the client, 9 from the server, with their validators. The variant is `threePlayer`. A name of its own per family keeps this mode apart from the
  2-player variants, the 4-seat games and Bughouse; one account has one seat at a time across all of them, in a queue, a room or a game. A move is the engine's text (`0d2-0d4`, `1b2-1b1=Q`); a position is `serializePosition`.
- **Authority.** The seat is the socket's, never the payload's. A move out of turn, of an eliminated seat or not legal is refused and changes nothing. Seats out of the game and stalemated seats (Q2) are skipped by the engine and
  cost nobody time. Clocks are three, counted on the server; a fallen flag puts the seat out (grey pieces, Q3).
- **Queue.** Three humans with the same time control start at once, in shuffled seats. DIFFERENCE: bots never fill it (4 Player fills after 30 s).
- **Friend room.** A code, up to three members; the host starts, and bots (server-side, "Bot (Amateur)", 1200) take the empty seats, as in 4 Player. No server bot is stronger than 1500, so that one decision stays short on the
  server's one thread.
- **Leaving.** Resign puts the seat out; sent twice, it is answered `ok` twice and happens once. A lost connection has 45 s to come back, then the seat is out. DIFFERENCE: no bot takes the seat over. While nobody at all is connected
  no seat is put out; after 45 s of that the game ends with no winner. Daily controls have no such countdown: their clock decides. A player who is out can still rejoin, to watch.
- **Only bots left (Q9, USER DECISION 2026-12-31).** The step that puts the last active human out (a resignation, a flag, 45 s away, a mate) also ends the game: one `multi_state` with the final position, one `multi_game_over` with the
  reason `onlyBots`, the bots still active in `winners` and in place 1. The clocks stop, no bot decides any more, and the room is kept and dropped like any finished game's; a spectator gets the same two messages. A human who is active but
  away still counts as a human until the 45 s are over. The card says "Only bots were left, so the game ended."
- **Not saved, not rated**, as 4 Player Online (its spec, C1): rooms live in the server's memory and a restart ends them. A result is kept 5 minutes for a player who comes back late.
- **Proof** (backend): `npm run test:multiseat` (mirror, whole games in lockstep with the app's engine, rooms, clocks, grace, bots, lobby; fake timers) and `npm run test:multiseatHandlers` (real sockets). App: `multiSeatWire.test.ts`.

## 17. The online screens (built in T6)

As section 16: the 4 Player pattern, with every difference listed. No server change.

- **Ways in.** The chip "3 Player Chess" in Quick Match and in Challenge Friend, right before the 4 Player chips (by number of players, command #93b). The code field of Challenge Friend finds a 3 Player room too (`friendCodeJoin.ts`). Running games are in the Watch list.
- **Queue** (`MultiSeatMatchmakingScreen`): "2 of 3 players". It says that bots do not fill it.
- **Friend room**: the 4 Player screen itself (`FourPlayerRoomScreen`) with a table of `multi_room_*` events and three seats. As in 4 Player the host needs at least one friend before Start, and a bot takes a seat that is still empty;
  its level is the server's (1200), there is nothing to choose.
- **Game** (`MultiSeatOnlineGameScreen`): the board, the seat cards, the move list and the result card of the local game. My seat is always at the bottom. The clocks are the server's.
  - *My move* is drawn at once beside the server's position (`pending`) and dropped when the server refuses it. An answer that does not come in 6 s takes it back and reads the room again.
  - *Order*: `seq` goes up by one; a gap asks for the whole room once.
  - *The start* (command #97d): the server's start is heard by the room or queue screen, and this screen listens only once it is open. A first move made in between was lost, and with my own turn next nothing else came
    to show the gap: the app waited for Red, the server for me. So a fresh game reads the room once (`multi_rejoin` on the same connection), without holding me up; an answer with nothing newer changes nothing.
  - *Premoves and arrows* as against bots (section 15): one premove, played when my turn comes, cancelled with a sentence when it is no longer legal.
  - *Resign* waits for a connection that holds the seat and is sent again until the server has it (the server counts it once).
  - *A player who is away*: "offline · 32s" on the card and above the board. A seat that is out turns grey, with the reason. There are no draw offers: 4 Player has none.
  - *Names*: a word too long for a card ends with "…" (`shortenWords`); the line above the board and the accessibility label have the whole name.
- **Spectator**: the same screen without a seat: no moves, three clocks, Rotate, the chat read-only.
- **Rejoin**: `activeGame` keeps the room and the seat's token (kind `threePlayer`). After a restart nothing can be played until the server answers `multi_rejoin`; position and clocks are then the server's, and the move list and the
  captured pieces are replayed from its moves. LIMIT: the moves do not say when somebody resigned out of turn, so after a rejoin that line may stand a little later in the list.
- **Files**: `multiSeatOnline.ts` (the view, pure), `multiSeatOnlineSession.ts` (when to send what), `multiSeatOnlineUi.ts` (sentences), `useMultiSeatOnlineGame.ts` (the hook).
- **Proof**: TESTING.md section 64.

## 18. 5 and 6 players at one device (built in T7a)

Play > card **"Multi Player Variations"** (USER DECISION 2026-12-28: one card, the purple of the 4 Player card) > 3 / 5 / 6 Player Chess > the shared setup > the time control > the same `MultiSeatGameScreen`. The number of
seats is the length of the setup; nothing else says which game it is.

- **The engine needed no change.** `multiSeatFiveSix.test.ts` proves sections 2, 3, 5 - 7 and every position of section 9 on 5 and 6 seats, and plays seeded random games to their end. No mirrored file changed.
- **People only until T7b**, which added the bots and the premoves against them (section 19). Online play came with T7c (section 20).
- **Colours.** Purple `#6a1b9a` and Cyan `#26c6da` (a light disc, so it takes the black pieces of a theme, like Yellow). The first purple and teal were 9 apart from the others for a colour-blind eye; now no two of the six are closer than
  the closest two of the 4 Player palette (CIE Lab, simulated for three kinds of colour blindness: `multiSeatBoardView.test.ts`).
- **Landscape** (`MultiSeatWideBody`): the window is locked while the game is open and portrait comes back after it (`useLandscapeLock`, Capablanca's). From left to right: zoom buttons, the board at full height, a side panel that scrolls:
  title, status, result, seat cards three to a row, move list, buttons. In a portrait window (a refused lock) the same three parts stand under one another.
- **Zoom** (`logic/multiSeatZoom.ts`, pure; `useBoardZoom`). A camera says how large the board is and where it lies behind a frame. The board is laid out at that scale, not stretched, so it is sharp and a finger is tested against the
  polygons it sees: touch point - camera = board point. Only while fingers move it is the drawn board stretched. From the whole board to 3.2 times as large (less on a tablet, whose cells are large already).
  - *Two fingers* pinch and pan. The second finger takes over from whatever the first was doing: a drag is given up, nothing is played. A finger left over does nothing until it is lifted.
  - *One finger* on a piece that can move still drags the piece; anywhere else it pans a zoomed board. Held still first it draws an arrow, as everywhere. A tap is a tap at any zoom.
  - *Buttons*: + and - by half as much again, Fit = the whole board. While the lower edge of the board is in view it stays there, so + brings the player at the bottom nearer to their own pieces. The zoom stays while the board turns to the next player; New Game shows the whole board.
  - *Off the frame* (command #94b): a cell whose middle is not in the frame cannot be touched and is no button for a screen reader; it is only drawn. Every cell can be panned into the frame. The frame stays out of the host's gear
    corner (CHECKLIST 21): the side panel is under it in landscape, the board begins 64 dp under the status bar in a portrait window.
- **Cell sizes** on a 740 x 360 phone: 13.0 dp with 5 players, 11.1 with 6 on the whole board; 41.6 and 35.6 at the largest zoom.
- **The result** lists all places, first to last (section 7, Q5).
- **Proof**: TESTING.md section 65.

## 19. Bots and premoves for 5 and 6 players (built in T7b)

The bot of section 15 plays them: same search, same levels, same WebView, same Diagnostics line. Any seat may be a bot, each with its own level; the setup opens as with 3 players (you are Red, everybody else a 1200 bot) and needs
one human. Nothing in the game screen had to change.

**Measured** (command #96, node on the cloud VM with three measuring processes at once; "depth in ms", one seeded game: the start / after 6 rounds / after 14 rounds; no clock cap). Node is a proxy: its times are not a phone's.

| Level | 3 seats | 5 seats | 6 seats |
|---|---|---|---|
| nodes per second | 230k - 260k | 160k - 190k | 130k - 165k |
| 400 | 1 / 1 / 0 (15 ms) | 1 / 1 / 0 in 1 / 3 / 18 | 1 / 1 / 1 in 1 / 2 / 14 |
| 600 | - | 1 / 1 / 1 in 1 / 1 / 13 | 1 / 1 / 1 in 1 / 2 / 9 |
| 800 | - | 1 / 1 / 1 in 1 / 2 / 3 | 1 / 1 / 1 in 1 / 2 / 9 |
| 1000 | 2 / 2 / 2 in 4 / 13 / 16 | 2 / 2 / 2 in 8 / 4 / 23 | 2 / 2 / 2 in 10 / 21 / 38 |
| 1200 | - | 2 / 2 / 2 in 8 / 4 / 18 | 2 / 2 / 2 in 9 / 19 / 34 |
| 1400 | - | 2 / 2 / 2 in 7 / 3 / 18 | 2 / 2 / 2 in 10 / 19 / 33 |
| 1600 | 3 / 2 / 3 in 17 / 64 / 46 | 3 / 3 / 2 in 44 / 41 / 94 | 3 / 3 / 2 in 57 / 106 / 116 |
| 1800 | - | 3 / 3 / 2 in 26 / 41 / 121 | 3 / 3 / 3 in 35 / 54 / 112 |
| 2000 | 4 / 3 / 4 in 20 / 125 / 92 | 4 / 4 / 3 in 50 / 160 / 177 | 4 / 3 / 3 in 80 / 178 / 184 |
| 2400 | 4 / 4 / 4 in 17 / 174 / 92 | 4 / 4 / 3 in 50 / 160 / 256 | 4 / 3 / 3 in 81 / 308 / 285 |
| 2600 | 5 / 4 / 4 in 85 / 247 / 234 | 5 / 4 / 3 in 259 / 372 / 338 | 4 / 4 / 3 in 430 / 425 / 368 |
| 2800 | 5 / 4 / 4 in 280 / 337 / 324 | 5 / 4 / 3 in 404 / 511 / 448 | 5 / 4 / 3 in 521 / 624 / 512 |

Depth 0 = the budget ended inside the first ply: the bot plays the best of the moves it had looked at (400 only: 8 % of the positions with 3 seats, 6 % with 5, 14 - 18 % with 6).

- **Decision: the node budgets and the 2.5 s cap of 3 players, for every level.** A node costs about 1.4 (5 seats) to 1.7 times (6) as much, but a bot's move is shown at the end of its think time anyway, so a smaller budget would
  make nobody wait less, only play worse. The cap, never more than the level's think time, ends every search: the longest stretch between two looks at the clock was 7 ms.
- **On a slow phone** (an ESTIMATE from the emulator's 25k - 49k nodes/s with 3 players, not a measurement): 17k - 34k with 5, 15k - 29k with 6. Then 30,000 nodes (up to 2000) take 2 s or less; from 2400 up the cap may end the
  search early, after about 37,000 nodes or more. `multiPlayerBots` prints the real numbers of the emulator.
- **Strength.** A higher level is never the weaker player by construction from 2000 up: it is the same search, continued (the tests pin it). Below, the material a bot loses in the round after its move falls from level to level in large
  samples, but neighbours differ less than a sample can show (5 seats, 160 moves each: 400 +0.11, 600 -0.08, 800 -0.16, 1000 -0.25, 1200 and 1400 -0.21, 1600 and 1800 -0.28 pawns a move; 6 seats: 0.46, 0.23, 0.14, 0.09, 0.06, 0.06,
  -0.03, -0.04). So the test compares 400, 800 and 1400 on fixed positions, not every pair. Not measured this way: 2600 and up.
- **One defect found and mended**: the search's number for a move, by which it remembers good quiet moves ("killers"), was the same for some pairs of moves on more than 128 cells, so on 160 and 192. It only ordered moves wrongly now and then; no illegal move
  and, in 30 measured positions, no other move played. `moveKey` is now unique up to 256 cells.
- **On the screen**: the zoom and the pan stay while bots move, also in the middle of a pinch; a bot's move is shown by the last-move colours. With one human the board never turns; with several it turns to the next human to move. Premoves,
  Undo, resigning and the end are section 15's.
- **Proof**: TESTING.md section 66.

## 20. 5 and 6 players online (built in T7c)

Sections 16 and 17 hold for five and six seats; this section lists only what a number of seats changes. The variant ids are `threePlayer`, `fivePlayer`, `sixPlayer`, and `MULTI_SEATS` (`multiSeatWire.ts`) says how many seats each has.

- **One server, not three.** One room class, one lobby and one friend-room manager serve the three games. A lobby is a time control AND a variant, so people who wait for different games never meet. A code opens the game it was made
  for. One account still has one seat, one queue or one room at a time across every mode of the app.
- **Queue.** Five or six humans with the same time control ("4 of 6 players"); bots never fill it. That many people may take long to come together: a friend room starts with two.
- **Friend room.** The same screen with five or six numbered seats, portrait; the page scrolls. The host needs one friend, bots of 1200 take the rest.
- **What a server bot costs** (compiled code, seeded games, three processes at once on a 4-core cloud VM; mean / p99 / longest decision in ms):

| Level | 3 seats | 5 seats | 6 seats |
|---|---|---|---|
| 1200 | 10 / 31 / 59 | 17 / 51 / 69 | 23 / 72 / 103 |
| 1500 | 11 / 36 / 55 | 18 / 61 / 71 | 23 / 71 / 76 |
| 1700 | 47 / 90 / 92 | 78 / 130 / 158 | 89 / 149 / 197 |

  Single readings of 102 and 103 ms were noise: each position decided three times costs at most 83 ms by its own best time, up to 1500. Decision: the ceiling of 1500 stays and rooms use 1200. With 6 seats that is close to the limit of
  100 ms per decision. The production server's processor was NOT measured.
- **The game in landscape.** Three players stay upright; five and six get section 18's screen (`MultiSeatWideBody`): the window is locked in landscape, also after a rejoin and for a spectator, and portrait comes back after it. The side
  panel holds the status, the connection, the result, the seat cards, the notes, the chat and the move list. Resign (a spectator: Rotate), Chat and Rules stand under it and never scroll away (command #97b).
- **Zoom.** The camera belongs to the screen, not to the board, so a move of another player, a premove, a refused move or a whole new snapshot leaves the zoom and the place alone.
- **One defect found and mended**: the app threw away a chat line from any seat after the third.
- **Proof**: TESTING.md section 67.
