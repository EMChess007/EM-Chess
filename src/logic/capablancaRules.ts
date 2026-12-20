/**
 * The "how to play" text of Capablanca and Capablanca Random (command #77), written from CAPABLANCA_SPEC.md section 2 (Fairy-Stockfish `capablanca` /
 * `caparandom`). Drawn by CapablancaRulesSheet; `capablancaRules.test.ts` pins the facts that are rules (board, castling squares, promotion pieces).
 */
import type { CapablancaVariant } from './capablancaGame';

export interface RulesSection {
  title: string;
  lines: string[];
}

export function capablancaRulesSheet(variant: CapablancaVariant): RulesSection[] {
  const sections: RulesSection[] = [
    {
      title: 'The board',
      lines: ['Chess on a board of 10 files (a to j) and 8 ranks. Every chess rule holds unless it is changed below.'],
    },
    {
      title: 'Two new pieces',
      lines: [
        'Archbishop (A): moves as a bishop OR as a knight. It is drawn as half a knight joined to half a bishop.',
        'Chancellor (C): moves as a rook OR as a knight. It is drawn as half a knight joined to half a rook.',
        'Both give check with either move.',
      ],
    },
    {
      title: 'Castling',
      lines: [
        'The king moves THREE squares: to the i-file (kingside, the rook goes to h) or to the c-file (queenside, the rook goes to d).',
        'As in chess: neither the king nor that rook has moved, the squares between them are empty, and the king is not in check and does not pass or land on an attacked square.',
        'Tap the king, then its destination square or the rook.',
      ],
    },
    {
      title: 'Pawns',
      lines: ['A double step from the second rank and en passant as in chess. A pawn on the last rank promotes to a queen, rook, bishop, knight, archbishop or chancellor.'],
    },
    {
      title: 'The end of the game',
      lines: [
        'Checkmate wins. Stalemate is a draw.',
        'Also a draw: the 50-move rule, the same position three times, or neither side able to mate.',
      ],
    },
  ];
  if (variant === 'caparandom') {
    sections.splice(1, 0, {
      title: 'Capablanca Random',
      lines: [
        'Every game starts from a new random setup of the back rank: the king between the two rooks, the two bishops on squares of different colours, Black mirroring White.',
        'Castling still puts the king on c or i and the rook next to it, wherever they started.',
      ],
    });
  }
  return sections;
}
