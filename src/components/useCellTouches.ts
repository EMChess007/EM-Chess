import { useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, type GestureResponderEvent, type PointerEvent as RNPointerEvent, type ViewInstance, type ViewProps } from 'react-native';
import { LONG_PRESS_MS } from '../logic/boardGestures';
import { EMPTY_TOUCH_BOOK, localOfTouch, stepTouches, type Point, type TouchBook, type TouchEventIn } from '../logic/boardTouches';

/**
 * Touches on a board whose cells are not a grid of squares (command #88: the multi-seat board): tap and drag-and-drop. What a touch MEANS is the app's one rule (logic/boardTouches.ts:
 * a tap ends within TAP_MAX_DRIFT_PX of its start, a touch that wandered further is a drag); which cell a point is in is the board's own answer (`cellAt`, the polygons it draws).
 *
 * `surfaceProps` go on one view with the board's exact bounds: on a phone a transparent one over everything drawn, so that it is the target of every touch; in a browser the board itself.
 * ONE FRAME (CHECKLIST.md section 12): where a touch BEGAN is read in that view's own frame -
 * `locationX / locationY` on a phone, the page point against the view's rectangle in a browser - and where it is NOW is that start plus how far the finger moved on the page. So no window,
 * status-bar or scroll offset enters, and a finger that leaves the view (where a phone's locationX changes its meaning) is still followed correctly.
 *
 * One finger at a time: a second one is ignored until the first is lifted. A touch that begins on a piece that can be dragged is kept from the scroll view around the board; anywhere else a
 * swipe scrolls the page as usual (the phone then cancels the touch, which does nothing here).
 *
 * MARKS (command #89), the app's one gesture (logic/boardArrows.ts): a finger HELD still on a cell for LONG_PRESS_MS and then dragged draws an arrow, lifted on the cell it began on it marks
 * that cell. The hold comes first, so the same finger on a piece that moves off at once still drags the piece, and a hold that never moves is still a tap.
 */
export interface CellTouchOptions {
  /** The cell under a point of the surface's frame, -1 for none. */
  cellAt: (point: Point) => number;
  canDrag: (cell: number) => boolean;
  onTap: (cell: number) => void;
  /** The finger left the place where it took this piece. */
  onDragStart: (from: number) => void;
  /** The piece was let go over `to` (-1: outside the board). */
  onDrop: (from: number, to: number) => void;
  /** Marks drawn by a finger. Absent: no hold is timed, and every drag is a piece or nothing. */
  marks?: { onArrow: (from: number, to: number) => void; onHighlight: (cell: number) => void };
}

/** The arrow a finger is drawing right now: from a cell to the finger, in the surface's frame. */
export interface CellLiveArrow {
  readonly from: number;
  readonly at: Point;
}

export interface CellDrag {
  readonly from: number;
  /** The cell under the finger, -1 for none. */
  readonly over: number;
  /** The finger, in the surface's frame. */
  readonly at: Point;
}

export interface CellTouches {
  surfaceRef: RefObject<ViewInstance | null>;
  surfaceProps: Pick<ViewProps, 'onTouchStart' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel' | 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onStartShouldSetResponder' | 'onMoveShouldSetResponder' | 'onResponderTerminationRequest'>;
  drag: CellDrag | null;
  liveArrow: CellLiveArrow | null;
}

type RawTouch = GestureResponderEvent['nativeEvent']['changedTouches'][number];

/** The mouse is a finger with this identifier (a touch identifier is a number written as text). */
const MOUSE_ID = 'mouse';

export function useCellTouches(options: CellTouchOptions): CellTouches {
  const surfaceRef = useRef<ViewInstance>(null);
  const bookRef = useRef<TouchBook>(EMPTY_TOUCH_BOOK);
  /** The piece being dragged; a ref besides the state because two events can arrive before a render. */
  const draggedRef = useRef<number | null>(null);
  const [drag, setDrag] = useState<CellDrag | null>(null);

  /** The hold being timed, and whether it is over: from then on the finger draws. */
  const holdRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const armedRef = useRef(false);
  const [liveArrow, setLiveArrow] = useState<CellLiveArrow | null>(null);
  useEffect(() => () => clearTimeout(holdRef.current), []);

  const stopDragging = () => {
    draggedRef.current = null;
    setDrag(null);
  };
  const stopDrawing = () => {
    clearTimeout(holdRef.current);
    armedRef.current = false;
    setLiveArrow(null);
  };

  const startLocalOf = (page: Point, touch?: RawTouch): Point | undefined => {
    if (Platform.OS !== 'web') return touch && localOfTouch(touch);
    const rect = (surfaceRef.current as unknown as HTMLElement | null)?.getBoundingClientRect();
    return rect && { x: page.x - rect.left - window.pageXOffset, y: page.y - rect.top - window.pageYOffset };
  };

  const begin = (id: string, page: Point, touch?: RawTouch) => {
    if (Object.keys(bookRef.current).length > 0) return;
    const local = startLocalOf(page, touch);
    if (!local) return;
    bookRef.current = stepTouches(bookRef.current, { kind: 'start', id, at: page, target: { kind: 'grid' }, local }).book;
    if (options.marks && options.cellAt(local) >= 0) holdRef.current = setTimeout(() => (armedRef.current = true), LONG_PRESS_MS);
  };

  const follow = (id: string, kind: 'move' | 'end' | 'cancel', page: Point) => {
    const tracked = bookRef.current[id];
    if (!tracked?.startLocal) return;
    const at: Point = { x: tracked.startLocal.x + page.x - tracked.start.x, y: tracked.startLocal.y + page.y - tracked.start.y };
    const event: TouchEventIn = kind === 'cancel' ? { kind, id } : { kind, id, at: page, local: at };
    const { book, tap } = stepTouches(bookRef.current, event);
    bookRef.current = book;
    const from = options.cellAt(tracked.startLocal);

    if (kind === 'move') {
      if (!book[id].drifted || from < 0) return;
      if (armedRef.current) {
        setLiveArrow({ from, at });
        return;
      }
      clearTimeout(holdRef.current);
      if (draggedRef.current === null) {
        if (!options.canDrag(from)) return;
        draggedRef.current = from;
        options.onDragStart(from);
      }
      setDrag({ from: draggedRef.current, over: options.cellAt(at), at });
      return;
    }
    const drawing = armedRef.current;
    stopDrawing();
    if (drawing && !tap) {
      const to = options.cellAt(at);
      if (kind !== 'end' || to < 0) return;
      if (to === from) options.marks?.onHighlight(from);
      else options.marks?.onArrow(from, to);
      return;
    }
    const dragged = draggedRef.current;
    if (dragged !== null) {
      stopDragging();
      if (kind === 'end') options.onDrop(dragged, options.cellAt(at));
      return;
    }
    if (!tap) return;
    // Both ends on the board, as on every board of the app; the cell is the one the finger left.
    const cell = options.cellAt(at);
    if (from >= 0 && cell >= 0) options.onTap(cell);
  };

  const eachTouch = (event: GestureResponderEvent, handle: (id: string, page: Point, touch: RawTouch) => void) => {
    for (const touch of Array.from(event.nativeEvent.changedTouches ?? [])) handle(String(touch.identifier), { x: touch.pageX, y: touch.pageY }, touch);
  };
  const ifMouse = (event: RNPointerEvent, handle: (page: Point) => void) => {
    // A finger's pointer events are ignored: its touch events arrive too.
    if (event.nativeEvent.pointerType === 'mouse') handle({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
  };

  return {
    surfaceRef,
    drag,
    liveArrow,
    surfaceProps: {
      onTouchStart: (event) => {
        // A finger whose lift was never reported (the app was interrupted) must not lock the board: it is not among the fingers that are down now.
        const down = Array.from(event.nativeEvent.touches ?? [], (touch) => String(touch.identifier));
        for (const id of Object.keys(bookRef.current)) if (!down.includes(id)) follow(id, 'cancel', { x: 0, y: 0 });
        eachTouch(event, begin);
      },
      onTouchMove: (event) => eachTouch(event, (id, page) => follow(id, 'move', page)),
      onTouchEnd: (event) => {
        // A browser follows a finger's tap with a click at the same point: it would land on whatever the tap has just opened there (the backdrop of the promotion picker, cancelling it).
        if (Platform.OS === 'web') event.preventDefault();
        eachTouch(event, (id, page) => follow(id, 'end', page));
      },
      onTouchCancel: (event) => eachTouch(event, (id, page) => follow(id, 'cancel', page)),
      onPointerDown: (event) =>
        ifMouse(event, (page) => {
          if (event.nativeEvent.button !== 0) return;
          // Without the capture a mouse let go outside the board would never be heard of again.
          (surfaceRef.current as unknown as HTMLElement | null)?.setPointerCapture?.(event.nativeEvent.pointerId);
          begin(MOUSE_ID, page);
        }),
      onPointerMove: (event) => ifMouse(event, (page) => follow(MOUSE_ID, 'move', page)),
      onPointerUp: (event) => ifMouse(event, (page) => follow(MOUSE_ID, 'end', page)),
      onPointerCancel: (event) => ifMouse(event, (page) => follow(MOUSE_ID, 'cancel', page)),
      // A phone only: being the responder keeps the native scroll view from taking the drag (a browser is told by `touchAction` instead).
      onStartShouldSetResponder: (event) => {
        const local = Platform.OS === 'web' ? undefined : localOfTouch(event.nativeEvent);
        const cell = local ? options.cellAt(local) : -1;
        return cell >= 0 && options.canDrag(cell);
      },
      // A finger that has been held on any cell is drawing: the scroll view must not take it either.
      onMoveShouldSetResponder: () => Platform.OS !== 'web' && armedRef.current,
      onResponderTerminationRequest: () => false,
    },
  };
}
