import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { COMPOUND_PIECE_HALVES, PIECE_PATHS, piecePathPaint, type PieceDrawType, type PieceInk, type PieceShapeType } from './pieceArt';

interface PieceIconProps {
  type: PieceDrawType;
  ink: PieceInk;
  /** The pixel size of the (square) icon. */
  size: number;
  /** Faded (an eliminated seat's piece): drawn at this opacity. */
  opacity?: number;
}

function Silhouette({ type, ink, size, opacity }: PieceIconProps & { type: PieceShapeType }) {
  const paint = piecePathPaint(ink);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" color={ink.fill} opacity={opacity ?? 1} pointerEvents="none">
      {PIECE_PATHS[type].map((d) => (
        <Path key={d} d={d} {...paint} />
      ))}
    </Svg>
  );
}

/**
 * One chess piece, drawn: the fill and the outline are the ones given (pieceArt.ts), on every platform and whatever fonts the phone has. Board art: it is sized from its cell and
 * never follows the system font scale. `memo`: a board draws up to 40 of them and re-renders every clock tick.
 *
 * Every paint property is explicit (`piecePathPaint`: fill, fill opacity, fill rule, stroke, stroke opacity, width, join, cap) and so are the SVG's own `color` (nothing reads `currentColor`)
 * and `opacity` (1 unless a faded seat says otherwise). The icon knows nothing about the square it stands on: there is no input it could derive a colour from (command #27d).
 *
 * Capablanca's archbishop / chancellor (COMPOUND_PIECE_HALVES): the knight's left half and the bishop's / rook's right half, each a whole silhouette in a box that shows
 * only its half (the same join as the image themes' generated A / C).
 */
function PieceIcon({ type, ink, size, opacity }: PieceIconProps) {
  if (type === 'a' || type === 'c') {
    const [left, right] = COMPOUND_PIECE_HALVES[type];
    const half = size / 2;
    return (
      <View style={{ width: size, height: size, flexDirection: 'row' }} pointerEvents="none">
        <View style={{ width: half, height: size, overflow: 'hidden' }}>
          <Silhouette type={left} ink={ink} size={size} opacity={opacity} />
        </View>
        <View style={{ width: size - half, height: size, overflow: 'hidden' }}>
          <View style={{ width: size, height: size, marginLeft: -half }}>
            <Silhouette type={right} ink={ink} size={size} opacity={opacity} />
          </View>
        </View>
      </View>
    );
  }
  return <Silhouette type={type} ink={ink} size={size} opacity={opacity} />;
}

export default memo(PieceIcon);
