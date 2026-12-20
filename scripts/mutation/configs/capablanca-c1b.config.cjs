// Mutation set for Capablanca C1b (command #76): CRC setups, FEN, SAN, results and the castling-text resolution in src/logic/capablanca. Each mutant breaks ONE
// real rule (CHECKLIST.md section 2); all expected KILLED by the capablanca test files.
//   npm run mutate -- scripts/mutation/configs/capablanca-c1b.config.cjs
const D = 'src/logic/capablanca/';
const m = (name, file, find, replace) => [name, D + file, find, replace];

module.exports = {
  copy: ['src', 'package.json', 'tsconfig.json', 'vitest.config.mts'],
  junction: ['node_modules'],
  cmd: 'npx vitest run src/logic/__tests__/capablanca --reporter=dot --bail=1',
  mutantTimeoutMs: 4 * 60 * 1000,
  mutants: [
    m('crc: bishops may share a colour', 'crc.ts', 'if (bishops[0] % 2 === bishops[1] % 2) return', 'if (false) return'),
    m('crc: the king may stand outside the rooks', 'crc.ts', "if (!(setup.indexOf('R') < king && king < setup.lastIndexOf('R')))", 'if (false)'),
    m('crc: index digit order changed (rest and triple swapped)', 'crc.ts', 'const rest = index % 60;', 'const rest = (index + 1) % 60;'),
    m('crc: modulo bias (no rejection)', 'crc.ts', 'if (state < UNBIASED_LIMIT) return state % CRC_SETUP_COUNT;', 'return state % CRC_SETUP_COUNT;'),
    m('crc: start FEN castling queenside first', 'crc.ts', 'return right.toUpperCase() + left.toUpperCase() + right + left;', 'return left.toUpperCase() + right.toUpperCase() + left + right;'),
    m('fen: CRC writes K Q k q', 'fen.ts', "const letter = variant === 'caparandom' ? FILE_LETTERS[rookFile] : kingside ? 'k' : 'q';", "const letter = kingside ? 'k' : 'q';"),
    m('fen: en passant written without an attacking pawn', 'fen.ts', '  if (!attacks) return null;', ''),
    m('fen: en passant kept with the pawn start square occupied', 'fen.ts', ' || pieceAt(pos, name(file, rank + toward)) !== null) return null;', ') return null;'),
    m('fen: repetition key ignores castling rights', 'fen.ts', "return `${placement} ${turn} ${castlingField(pos, 'caparandom')} ${fsfEpSquare(pos) ?? '-'}`;", "return `${placement} ${turn} ${fsfEpSquare(pos) ?? '-'}`;"),
    m('san: no rank disambiguation (file always)', 'san.ts', "else if (!others.some((m) => m.from.slice(1) === move.from.slice(1))) san += move.from.slice(1);", ''),
    m('san: disambiguation across piece types', 'san.ts', ' && typeLetter(pos, m.from) === type,', ','),
    m('san: mate written as check', 'san.ts', "gameStatus(after).kind === 'checkmate' ? '#' : '+'", "'+'"),
    m('san: en passant without x', 'san.ts', "m.kind === 'enPassant' || (", '('),
    m('result: 50-move rule at 99', 'result.ts', 'if (current.halfmoveClock >= 100)', 'if (current.halfmoveClock >= 99)'),
    m('result: twofold repetition draws', 'result.ts', 'if (seen >= 3)', 'if (seen >= 2)'),
    m('result: bishops of both colours ignored', 'result.ts', "if (own.includes('b') && (bishopShades.size > 1 || unbound > 0)) return false;", "if (own.includes('b') && unbound > 0) return false;"),
    m('result: archbishop treated as a minor piece', 'result.ts', "'prqac'.includes(t)", "'prqc'.includes(t)"),
    m('result: insufficient for one side only is a draw', 'result.ts', "capablancaInsufficientMaterial(current, 'w') && capablancaInsufficientMaterial(current, 'b')", "capablancaInsufficientMaterial(current, 'w') || capablancaInsufficientMaterial(current, 'b')"),
    m('engine: a text naming a king step and a castling picks the castling', 'engine.ts', '  if (plain >= 0) return plain;\n', ''),
    m('engine: king-takes-rook castling text not accepted', 'engine.ts', '  return publicMoves.findIndex((m) => isCastle(m) && m.from + m.rookFrom === move);', '  return -1;'),
  ],
};
