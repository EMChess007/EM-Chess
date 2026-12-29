import { useState } from 'react';
import type { SeatCount } from './multiSeat';
import { clampCamera, fitCamera, isZoomed, maxScale, stepCamera, zoomArea, type BoardCamera, type Size, type ZoomArea } from './multiSeatZoom';

export interface BoardZoom {
  readonly area: ZoomArea;
  readonly camera: BoardCamera;
  readonly setCamera: (camera: BoardCamera) => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fit: () => void;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
}

/** The zoom of one game screen (command #94): kept while the board turns to the next player, whose half is then at the same place; `fit` shows the whole board again. A new frame (a turned phone) keeps what fits it. */
export function useBoardZoom(seats: SeatCount, frame: Size): BoardZoom {
  const area = zoomArea(seats, frame);
  const [chosen, setChosen] = useState<BoardCamera | null>(null);
  const camera = chosen ? clampCamera(area, chosen) : fitCamera(area);
  return {
    area,
    camera,
    setCamera: setChosen,
    zoomIn: () => setChosen(stepCamera(area, camera, 1)),
    zoomOut: () => setChosen(stepCamera(area, camera, -1)),
    fit: () => setChosen(null),
    canZoomIn: camera.scale < maxScale(area),
    canZoomOut: isZoomed(camera),
  };
}
