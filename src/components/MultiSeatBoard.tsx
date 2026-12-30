import { memo, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import {
  EMPTY,
  KING,
  PROMOTIONS,
  activeSeats,
  cellName,
  isActive,
  isDark,
  isInCheck,
  legalMoves,
  moveText,
  pieceOf,
  seatOf,
  serializePosition,
  typeOf,
  type Move,
  type MultiSeatState,
  type Point,
} from '../logic/multiSeat';
import { addArrow, toggleHighlight, type SquareArrow } from '../logic/fourPlayer';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES, MULTI_SEAT_PIECE_SET, boardView, cellAtPoint, positionEpoch, type BoardView, type CellShape } from '../logic/multiSeatBoardView';
import { canPremove, describePremove, isPromotionPremove, type MultiSeatPremove } from '../logic/multiSeatPremove';
import { gestureCamera, inFrame, isZoomed, type BoardCamera } from '../logic/multiSeatZoom';
import type { BoardZoom } from '../logic/useBoardZoom';
import { useActiveBoardTheme, useActivePieceTheme } from '../logic/themeHooks';
import type { PieceImageMap } from '../types/theme';
import { ArrowShape, END_INSET_RATIO, HIGHLIGHT_COLOR } from './BoardAnnotations';
import { getE2eStateProbe } from './devOverlayRegistry';
import type { PieceShapeType } from './pieceArt';
import { pieceImageSource } from './pieceImageSource';
import PieceIcon from './PieceIcon';
import PromotionPicker from './PromotionPicker';
import { useCellTouches, type CellLiveArrow } from './useCellTouches';
import { useClearAnnotationsOnMove } from './useClearAnnotationsOnMove';
import { useStableCallback } from './useStableCallback';

/** By engine piece type (1 pawn .. 6 king). */
const SHAPE_OF_TYPE: readonly PieceShapeType[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];
const TYPE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
const GREY = '#8f8f8f';
const PIECE_OUTLINE = 'rgba(0,0,0,0.85)';
const SELECTED_COLOR = '#a2d149';
const LAST_MOVE_COLOR = '#f7ec74';
/** The 4 Player board's premove colour. */
const PREMOVE_COLOR = '#8ec5ff';
const CHECK_COLOR = '#e53935';
/** A dragged piece is drawn larger, and above the finger that would hide it. */
const DRAG_SCALE = 2;
const DRAG_LIFT = 30;
/** .. but on a zoomed board, whose pieces are large already, only a little. */
const MIN_DRAG_SCALE = 1.2;
const MIN_PICKER_BUTTON = 56;
/** A board that cannot be zoomed: all of it, at its own place. */
const NO_ZOOM: BoardCamera = { scale: 1, x: 0, y: 0 };
/** Tells the Android device matrix that a cell outside this frame is reached by panning (scripts/browser/android-matrix-checks.mjs). */
const matrixPannable = { dataSet: { matrixPannable: '1' } } as object;

const pointsText = (shape: CellShape): string => shape.points.map((p) => `${p.x},${p.y}`).join(' ');
/** react-native-web renders `dataSet` as data-* attributes (a phone ignores it): the tests read which piece, of which seat, a drawn piece is. */
const seatPieceData = (seat: number, type: number) => ({ dataSet: { seatPiece: `${seat}:${SHAPE_OF_TYPE[type]}` } }) as object;

interface SeatPieceProps {
  piece: number;
  size: number;
  /** The piece of an eliminated seat. */
  grey: boolean;
  /** The active piece theme's images (undefined for the built-in vector theme). */
  images: PieceImageMap | undefined;
}

/** One piece in the active theme, as on the 4 Player board: the vector set in the seat's colour, or an image theme's own white / black piece on a disc in the seat's colour. */
const SeatPiece = memo(function SeatPiece({ piece, size, grey, images }: SeatPieceProps) {
  const seat = seatOf(piece);
  const type = typeOf(piece);
  const shape = SHAPE_OF_TYPE[type];
  const colour = grey ? GREY : MULTI_SEAT_COLORS[seat];
  const uri = images?.[`${MULTI_SEAT_PIECE_SET[seat]}${shape}`];
  return (
    <View style={[styles.piece, { width: size, height: size }, uri ? { borderRadius: size / 2, backgroundColor: colour } : null, grey && styles.grey]} {...seatPieceData(seat, type)}>
      {uri ? (
        <Image source={pieceImageSource(uri)} style={{ width: size * 0.82, height: size * 0.82 }} resizeMode="contain" />
      ) : (
        <PieceIcon type={shape} ink={{ fill: colour, outline: PIECE_OUTLINE }} size={size} />
      )}
    </View>
  );
});

/** The cells' polygons. `fills` is by cell index. */
const CellPolygons = memo(function CellPolygons({ cells, fills, line, width, height }: { cells: readonly CellShape[]; fills: readonly string[]; line: string; width: number; height: number }) {
  return (
    <Svg width={width} height={height} style={styles.layer} pointerEvents="none">
      {cells.map((shape, cell) => (
        <Polygon key={cell} points={pointsText(shape)} fill={fills[cell]} stroke={line} strokeWidth={0.75} strokeLinejoin="round" />
      ))}
    </Svg>
  );
});

interface CellProps {
  cell: number;
  shape: CellShape;
  piece: number;
  grey: boolean;
  /** 0 none, 1 a quiet move ends here, 2 a capture. */
  target: 0 | 1 | 2;
  inCheck: boolean;
  /** The piece is in the player's hand: only its ghost stays. */
  lifted: boolean;
  /** Its middle is in the frame of a zoomed board. If not, it is only a picture: no button, no name. */
  reachable: boolean;
  images: PieceImageMap | undefined;
  /** Screen-reader activation only: touches are handled for the whole board by useCellTouches. */
  onPress: (cell: number) => void;
}

/** What stands on a cell, inside the cell's inscribed circle: the piece, the check ring, the legal-move dot or ring. Also what a screen reader hears. */
const Cell = memo(function Cell({ cell, shape, piece, grey, target, inCheck, lifted, reachable, images, onPress }: CellProps) {
  const size = shape.radius * 2;
  const occupant = piece === EMPTY ? '' : `, ${grey ? 'eliminated ' : ''}${MULTI_SEAT_NAMES[seatOf(piece)]} ${TYPE_NAMES[typeOf(piece)]}`;
  return (
    <View
      {...(reachable
        ? {
            accessible: true,
            accessibilityRole: 'button',
            onAccessibilityTap: () => onPress(cell),
            accessibilityLabel: `${cellName(cell)}${occupant}${inCheck ? ', in check' : ''}${target ? ', can move here' : ''}`,
          }
        : { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true })}
      style={[styles.piece, styles.layer, { left: shape.centre.x - shape.radius, top: shape.centre.y - shape.radius, width: size, height: size }, lifted && styles.lifted]}
    >
      {piece !== EMPTY && <SeatPiece piece={piece} size={size} grey={grey} images={images} />}
      {inCheck && <View testID="check-ring" style={[styles.layer, styles.checkRing, { width: size, height: size, borderRadius: size / 2 }]} />}
      {target === 1 && <View style={[styles.dot, { width: size * 0.4, height: size * 0.4, borderRadius: size * 0.2 }]} />}
      {target === 2 && <View style={[styles.layer, styles.captureRing, { width: size, height: size, borderRadius: size / 2 }]} />}
    </View>
  );
});

/** The arrows and marked cells of the players' fingers, kept as CELLS and drawn through the current rotation: a turned board keeps pointing at the same cells. Colours and shape of every board. */
const Annotations = memo(function Annotations({ view, arrows, highlights, live }: { view: BoardView; arrows: readonly SquareArrow[]; highlights: readonly number[]; live: CellLiveArrow | null }) {
  // As on the other boards the size of an arrow follows the piece's place: here the width of a cell at the centre, the widest one.
  const widest = Math.max(...view.cells.map((cell) => cell.radius * 2));
  const arrowFrom = (from: number) => ({ from: view.cells[from].centre, insetStart: view.cells[from].radius * 2 * END_INSET_RATIO, scale: Math.min(1, widest / 40) });
  return (
    <View testID="multi-seat-annotations" style={styles.layer} pointerEvents="none">
      <Svg width={view.width} height={view.height} pointerEvents="none">
        {highlights.map((cell) => (
          <Polygon key={cell} points={pointsText(view.cells[cell])} fill={HIGHLIGHT_COLOR} />
        ))}
        {arrows.map((arrow, index) => (
          <ArrowShape key={index} {...arrowFrom(arrow.from)} to={view.cells[arrow.to].centre} />
        ))}
        {live && <ArrowShape {...arrowFrom(live.from)} to={live.at} />}
      </Svg>
    </View>
  );
});

const PROMOTION_NAMES: Record<number, string> = { 5: 'Queen', 4: 'Rook', 3: 'Bishop', 2: 'Knight' };

/** A choice made on one position (the selected piece, an open promotion). It is worth nothing on any other position, so a new state needs no clean-up; the premover's is kept (see `holds`). */
interface On<T> {
  readonly state: MultiSeatState;
  readonly value: T;
}

interface FromTo {
  readonly from: number;
  readonly to: number;
}

interface MultiSeatBoardProps {
  state: MultiSeatState;
  /** The seat drawn at the bottom. */
  viewSeat: number;
  /** The whole board's width in dp (`boardWidthFor`, or `zoom.area.fit.width`); the height follows from its shape. */
  width: number;
  /** The boards of 5 and 6 (command #94): seen through the frame of this zoom, which two fingers, and one on a zoomed board, move. Omitted: the whole board, as for 3 players. */
  zoom?: BoardZoom;
  lastMove: Move | null;
  /** A legal move of the seat to move. */
  onMove: (move: Move) => void;
  /** Hold a finger, then drag: an arrow, or a marked cell (useCellTouches). Off by default, as on the other boards. */
  enableAnnotations?: boolean;
  /** Against bots: the ONE seat this board plays. On another seat's turn its pieces set a premove instead (command #90). Omitted: whoever is to move plays, pass and play. */
  ownSeat?: number;
  /** Online: false while a move cannot be sent (a spectator, no connection, the last move not answered yet). Nothing can be played; a premove can still be set. */
  interactive?: boolean;
  /** The queued premove, shown on its two cells, and where a new one goes (it replaces the old one). */
  premove?: MultiSeatPremove | null;
  onPremove?: (premove: MultiSeatPremove) => void;
}

/**
 * The board of 3, 5 or 6 players on fused half-boards (command #88, MULTISEAT_SPEC.md section 13). Drawn and hit-tested from the same polygons (logic/multiSeatBoardView.ts);
 * turned so that `viewSeat` is at the bottom, pieces always upright. The seat to move plays by tap-select + tap-target or by dragging.
 *
 * A diagonal that branches at the centre needs no extra question: every cell is reached by ONE route (multiSeatGeometry.test.ts), so the target cell names the branch. The only moves that
 * share both ends are the four promotions, and the picker asks which.
 *
 * ZOOM: the board is laid out at the camera's scale and shifted behind its frame, so it stays sharp and a finger is tested against the polygons it sees. Only while fingers move the camera is the
 * laid-out board stretched by a transform; it is laid out anew when they are lifted. Fingers, the dragged piece and the arrow's end are in the FRAME's coordinates.
 */
export default function MultiSeatBoard({ state, viewSeat, width, zoom, lastMove, onMove, enableAnnotations = false, ownSeat, interactive = true, premove = null, onPremove }: MultiSeatBoardProps) {
  const theme = useActiveBoardTheme();
  const { images } = useActivePieceTheme();
  const camera = zoom?.camera ?? NO_ZOOM;
  const view = useMemo(() => boardView(state.seats, viewSeat, width * camera.scale), [state.seats, viewSeat, width, camera.scale]);
  const frame = zoom?.area.frame ?? view;
  /** Where the fingers have brought the camera since they went down. The ref is read when they are lifted, which can come before a render. */
  const [liveCamera, setLiveCamera] = useState<BoardCamera | null>(null);
  const liveCameraRef = useRef<BoardCamera | null>(null);
  const onBoard = (point: Point): Point => ({ x: point.x - camera.x, y: point.y - camera.y });
  const playing = interactive && (ownSeat === undefined || state.turn === ownSeat);
  const premoving = ownSeat !== undefined && onPremove !== undefined && canPremove(state, ownSeat);
  const moves = useMemo(() => (playing ? legalMoves(state) : []), [playing, state]);
  const [selection, setSelection] = useState<On<number> | null>(null);
  const [promotion, setPromotion] = useState<On<FromTo> | null>(null);

  const isOwn = (cell: number): boolean => state.cells[cell] !== EMPTY && seatOf(state.cells[cell]) === ownSeat;
  /** The choice still stands: on its own position, and for the one seat of a game against bots also through the others' moves, while its piece is still there (as on the 4 Player board). */
  const holds = (on: On<unknown>, cell: number): boolean =>
    on.state === state || (ownSeat !== undefined && !state.result && isActive(state, ownSeat) && isOwn(cell) && on.state.cells[cell] === state.cells[cell]);
  const selected = selection && holds(selection, selection.value) ? selection.value : -1;
  const promoting = promotion && holds(promotion, promotion.value.from) ? promotion.value : null;

  const select = (cell: number) => setSelection(cell < 0 ? null : { state, value: cell });
  const canMove = (cell: number): boolean => moves.some((move) => move.from === cell);

  /** Plays from -> to if it is legal (a promotion first asks for the piece). */
  const play = (from: number, to: number): boolean => {
    const options = moves.filter((move) => move.from === from && move.to === to);
    if (options.length === 0) return false;
    if (options.length > 1) setPromotion({ state, value: { from, to } });
    else {
      select(-1);
      onMove(options[0]);
    }
    return true;
  };

  /** Queues from -> to: any cell without an own piece will do, whether it is legal is known only when the turn is back. */
  const queuePremove = (from: number, to: number) => {
    if (ownSeat === undefined || isOwn(to)) return;
    if (isPromotionPremove(state, ownSeat, from, to)) {
      setPromotion({ state, value: { from, to } });
      return;
    }
    select(-1);
    onPremove?.({ from, to, promotion: 0 });
  };

  /** Stable, so that it does not defeat the cells' `memo`. */
  const tap = useStableCallback((cell: number) => {
    if (premoving) {
      if (selected >= 0 && !isOwn(cell)) queuePremove(selected, cell);
      else select(isOwn(cell) && cell !== selected ? cell : -1);
      return;
    }
    if (selected >= 0 && play(selected, cell)) return;
    select(canMove(cell) && cell !== selected ? cell : -1);
  });

  const choosePromotion = (type: number) => {
    setPromotion(null);
    select(-1);
    if (!promoting) return;
    if (premoving) {
      onPremove?.({ ...promoting, promotion: type });
      return;
    }
    const move = moves.find((option) => option.from === promoting.from && option.to === promoting.to && option.promotion === type);
    if (move) onMove(move);
  };

  const [arrows, setArrows] = useState<readonly SquareArrow[]>([]);
  const [highlights, setHighlights] = useState<readonly number[]>([]);
  // The app-wide rule (logic/annotationLifecycle.ts): cleared when the position changes, never by a turn, a skip, an elimination or a turned board.
  // Nothing to clear is no new state: a fresh [] rendered the whole board a second time after every move (command #97b).
  useClearAnnotationsOnMove(positionEpoch(state), () => {
    setArrows((prev) => (prev.length > 0 ? [] : prev));
    setHighlights((prev) => (prev.length > 0 ? [] : prev));
  });

  const { surfaceRef, surfaceProps, drag, liveArrow } = useCellTouches({
    // What lies outside the frame cannot be seen, so it cannot be touched (a drag may end there).
    cellAt: (point) => (point.x < 0 || point.y < 0 || point.x > frame.width || point.y > frame.height ? -1 : cellAtPoint(view, onBoard(point))),
    canDrag: (cell) => (premoving ? isOwn(cell) : canMove(cell)),
    onTap: tap,
    onDragStart: select,
    onDrop: (from, to) => (premoving ? queuePremove(from, to) : void play(from, to)),
    marks: enableAnnotations
      ? { onArrow: (from, to) => setArrows((prev) => addArrow(prev, from, to)), onHighlight: (cell) => setHighlights((prev) => toggleHighlight(prev, cell)) }
      : undefined,
    camera: zoom && {
      pans: isZoomed(camera),
      onGesture: (from, to) => {
        liveCameraRef.current = gestureCamera(zoom.area, camera, from, to);
        setLiveCamera(liveCameraRef.current);
      },
      onGestureEnd: () => {
        if (liveCameraRef.current) zoom.setCamera(liveCameraRef.current);
        liveCameraRef.current = null;
        setLiveCamera(null);
      },
    },
  });

  const fills = useMemo(
    () =>
      view.cells.map((_, cell) => {
        if (cell === selected) return SELECTED_COLOR;
        if (premove && (cell === premove.from || cell === premove.to)) return PREMOVE_COLOR;
        if (lastMove && (cell === lastMove.from || cell === lastMove.to)) return LAST_MOVE_COLOR;
        return isDark(cell) ? theme.darkColor : theme.lightColor;
      }),
    [view, selected, premove, lastMove, theme.darkColor, theme.lightColor],
  );
  const targets = useMemo(() => new Map(moves.filter((move) => move.from === selected).map((move) => [move.to, move.captured === EMPTY ? 1 : 2] as const)), [moves, selected]);
  const checkedKings = useMemo(
    () => new Set(activeSeats(state).filter((seat) => isInCheck(state, seat)).map((seat) => state.cells.indexOf(pieceOf(seat, KING)))),
    [state],
  );
  const greyAt = (cell: number): boolean => state.cells[cell] !== EMPTY && !isActive(state, seatOf(state.cells[cell]));

  const canDropOn = (cell: number): boolean => (premoving ? cell >= 0 && !isOwn(cell) : targets.has(cell));
  const over = drag && canDropOn(drag.over) ? view.cells[drag.over] : null;
  const held = drag ? view.cells[drag.from].radius * 2 * Math.max(MIN_DRAG_SCALE, DRAG_SCALE / camera.scale) : 0;
  const pickerButton = Math.max(MIN_PICKER_BUTTON, width / 7);
  const stretch = liveCamera ? liveCamera.scale / camera.scale : 1;
  // A transform works about the middle of the view, a camera from its corner.
  const moving = liveCamera && {
    transform: [
      { translateX: liveCamera.x - camera.x + ((stretch - 1) * view.width) / 2 },
      { translateY: liveCamera.y - camera.y + ((stretch - 1) * view.height) / 2 },
      { scale: stretch },
    ],
  };
  // A phone reports a touch in the frame of the view it landed on, so there one view covers everything drawn. A browser measures the board itself, and needs no cover.
  const cover = Platform.OS !== 'web';
  const E2eProbe = getE2eStateProbe();
  return (
    <>
      <View
        testID="multi-seat-board"
        style={[styles.board, { width: frame.width, height: frame.height }]}
        {...(cover ? {} : { ref: surfaceRef, ...surfaceProps })}
      >
        <View {...(zoom && matrixPannable)} style={[StyleSheet.absoluteFill, zoom && styles.frame]} pointerEvents="box-none">
          <View testID="multi-seat-content" style={[styles.layer, { left: camera.x, top: camera.y, width: view.width, height: view.height }, moving]}>
            <CellPolygons cells={view.cells} fills={fills} line={theme.darkColor} width={view.width} height={view.height} />
            {over && (
              <Svg width={view.width} height={view.height} style={styles.layer} pointerEvents="none">
                <Polygon points={pointsText(over)} fill={SELECTED_COLOR} stroke="#ffffff" strokeWidth={2} />
              </Svg>
            )}
            {view.cells.map((shape, cell) => (
              <Cell
                key={cell}
                cell={cell}
                shape={shape}
                piece={state.cells[cell]}
                grey={greyAt(cell)}
                target={targets.get(cell) ?? 0}
                inCheck={checkedKings.has(cell)}
                lifted={drag?.from === cell}
                reachable={!zoom || inFrame(frame, camera, shape.centre)}
                images={images}
                onPress={tap}
              />
            ))}
            {(liveArrow || arrows.length > 0 || highlights.length > 0) && (
              <Annotations view={view} arrows={arrows} highlights={highlights} live={liveArrow && { from: liveArrow.from, at: onBoard(liveArrow.at) }} />
            )}
          </View>
        </View>
        {drag && state.cells[drag.from] !== EMPTY && (
          <View testID="dragged-piece" pointerEvents="none" style={[styles.layer, { left: drag.at.x - held / 2, top: drag.at.y - held / 2 - DRAG_LIFT }]}>
            <SeatPiece piece={state.cells[drag.from]} size={held} grey={false} images={images} />
          </View>
        )}
        {cover && <View ref={surfaceRef} testID="multi-seat-surface" style={StyleSheet.absoluteFill} {...surfaceProps} />}
        {/* DEV ONLY, the Android end-to-end build: the board's state for the driver (src/dev/E2eStateProbe.tsx). Null everywhere else. */}
        {E2eProbe && (
          <E2eProbe
            channel="board-3p"
            rectOf={surfaceRef}
            state={{
              seats: state.seats,
              // Where the board lies, as parts of the touch surface: left, top, width, height. [0, 0, 1, 1] is the whole board in its own frame.
              box: [camera.x / frame.width, camera.y / frame.height, view.width / frame.width, view.height / frame.height],
              position: serializePosition(state),
              turn: state.turn,
              viewSeat,
              selected: selected < 0 ? null : cellName(selected),
              lastMove: lastMove && moveText(lastMove),
              premove: premove && describePremove(premove),
              result: state.result?.reason ?? null,
            }}
          />
        )}
      </View>
      {/* Outside the board's view: the touches of a browser's modal reach the handlers of the view it is written in. */}
      <PromotionPicker
        visible={promoting !== null}
        choices={PROMOTIONS}
        buttonSize={pickerButton}
        labelFor={(type) => PROMOTION_NAMES[type]}
        renderChoice={(type) => <SeatPiece piece={pieceOf(ownSeat ?? state.turn, type)} size={pickerButton * 0.85} grey={false} images={images} />}
        onChoose={choosePromotion}
        onCancel={() => {
          setPromotion(null);
          select(-1);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // The browser's own gestures (scrolling, selecting text) stay off the board; a phone ignores both.
  board: { alignSelf: 'center', touchAction: 'none', userSelect: 'none' } as ViewStyle,
  frame: { overflow: 'hidden' },
  layer: { position: 'absolute' },
  piece: { alignItems: 'center', justifyContent: 'center' },
  grey: { opacity: 0.6 },
  lifted: { opacity: 0.35 },
  dot: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.35)' },
  captureRing: { borderWidth: 2.5, borderColor: 'rgba(0,0,0,0.5)' },
  checkRing: { borderWidth: 3, borderColor: CHECK_COLOR },
});
