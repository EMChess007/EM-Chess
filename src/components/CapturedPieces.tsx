import { StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import type { PieceColor, PieceType } from '../types/chess';
import { pieceInk, type PieceShapeType } from './pieceArt';
import PieceIcon from './PieceIcon';

// Lowest value first, matching how chess.com orders a captured-pieces row.
const DISPLAY_ORDER: PieceType[] = ['p', 'n', 'b', 'm', 'r', 'q'];

interface CapturedPiecesProps {
  /** Types of the opponent's pieces this player has captured. */
  pieces: PieceType[];
  /** The color of the captured pieces themselves — a captured piece is always shown in its own
   * original color (e.g. White's row of captures shows small black icons), matching chess.com. */
  color: PieceColor;
  /** This player's material lead in points. Only the side actually ahead shows a badge — 0 (or
   * a trailing side, which this screen never passes a positive number for) renders nothing. */
  advantage: number;
  /** One line that never wraps (the Capablanca landscape panel puts it in a horizontal scroller, command #79b). Default: wraps at 160 dp, as every other screen. */
  singleLine?: boolean;
}

export default function CapturedPieces({ pieces, color, advantage, singleLine = false }: CapturedPiecesProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  if (pieces.length === 0 && advantage <= 0) return null;

  const sorted = [...pieces].sort((a, b) => DISPLAY_ORDER.indexOf(a) - DISPLAY_ORDER.indexOf(b));

  return (
    <View style={[styles.row, singleLine && styles.singleLine]}>
      {sorted.map((type, i) => (
        <View key={i} style={styles.icon} accessibilityLabel={`captured ${color === 'w' ? 'white' : 'black'} ${type}`}>
          {/* A captured Knightmate Commoner (type 'm') is drawn as the king silhouette, the picture it is built from (Piece.knightmateShape). */}
          <PieceIcon type={(type === 'm' ? 'k' : type) as PieceShapeType} ink={pieceInk(color)} size={18} />
        </View>
      ))}
      {advantage > 0 && <Text style={styles.advantage}>+{advantage}</Text>}
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      maxWidth: 160,
    },
    singleLine: {
      flexWrap: 'nowrap',
      maxWidth: undefined,
    },
    icon: {
      marginRight: -3,
    },
    advantage: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textSecondary,
      marginLeft: 6,
    },
  });
}
