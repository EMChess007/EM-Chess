import { describe, expect, it } from 'vitest';
import {
  cellAt,
  cellName,
  geometryForSeats,
  isCentreCell,
  isDark,
  ownerOf,
  parseCell,
  rotateCell,
  type MultiSeatGeometry,
  type Point,
  type Ray,
  type SeatCount,
} from '../multiSeat/geometry';

/**
 * MULTISEAT_SPEC.md sections 2-4. Three independent proofs that the lines are right:
 *   1. LITERAL lists for 3 seats, written by hand from the spec (its section 4 tables);
 *   2. the lines are compared with the drawn POLYGONS: a step must cross a shared edge / corner, and a line must leave a cell opposite to where it came in;
 *   3. with 2 seats the same code must be the ordinary 8 x 8 board, compared with plain file / rank arithmetic.
 */

const ALL: SeatCount[] = [2, 3, 5, 6];
const names = (cells: readonly number[]): string => cells.map(cellName).join(' ');
const byName = (list: string): string => list.split(' ').sort().join(' ');
const sortedNames = (cells: readonly number[]): string => cells.map(cellName).sort().join(' ');
const written = (rays: readonly Ray[]): string[] => rays.map((ray) => `${ray.direction}: ${names(ray.cells)}`);
const allRays = (g: MultiSeatGeometry, cell: number): readonly Ray[] => [...g.orthogonalRays[cell], ...g.diagonalRays[cell]];

describe('cells and names', () => {
  it.each([
    [3, 96],
    [5, 160],
    [6, 192],
    [2, 64],
  ] as const)('%i seats have %i cells', (seats, count) => {
    const g = geometryForSeats(seats);
    expect(g.cellCount).toBe(count);
    for (const table of [g.neighbours, g.orthogonalRays, g.diagonalRays, g.knights, g.kings, g.polygons]) expect(table).toHaveLength(count);
    expect(g.outline).toHaveLength(seats * 2);
  });

  it('names every cell once and reads it back; refuses what is not on the board', () => {
    for (const seats of ALL) {
      const all = Array.from({ length: seats * 32 }, (_, cell) => cell);
      expect(new Set(all.map(cellName)).size).toBe(seats * 32);
      for (const cell of all) expect(parseCell(cellName(cell), seats)).toBe(cell);
    }
    expect(cellName(0)).toBe('0a1');
    expect(cellName(95)).toBe('2h4');
    expect(cellAt(1, 4, 3)).toBe(60);
    expect(cellName(60)).toBe('1e4');
    for (const bad of ['3a1', '0a5', '0a0', '0i1', 'a1', '0A1', '00a1', '']) expect(parseCell(bad, 3)).toBe(-1);
    expect(parseCell('3a1', 5)).toBe(96);
  });

  it('refuses a number of seats the spec does not define', () => {
    for (const seats of [0, 1, 4, 7, NaN]) expect(() => geometryForSeats(seats as SeatCount)).toThrow(/half-board/);
  });
});

/** Spec section 4: seat 0's left neighbour is seat 1, its right neighbour seat 2. */
const LINES: Record<string, { orthogonal: string[]; diagonal: string[]; knight: string }> = {
  // a corner of the board; its long diagonal goes through the centre and branches
  '0a1': {
    orthogonal: ['forward: 0a2 0a3 0a4 1h4 1h3 1h2 1h1', 'right: 0b1 0c1 0d1 0e1 0f1 0g1 0h1'],
    diagonal: ['forwardRight: 0b2 0c3 0d4 1d4 1c3 1b2 1a1', 'forwardRight: 0b2 0c3 0d4 2d4 2c3 2b2 2a1'],
    knight: '0c2 0b3',
  },
  // the outer end of the seam with seat 1
  '0a4': {
    orthogonal: ['forward: 1h4 1h3 1h2 1h1', 'right: 0b4 0c4 0d4 0e4 0f4 0g4 0h4', 'back: 0a3 0a2 0a1'],
    diagonal: ['forwardRight: 1g4 1f3 1e2 1d1', 'backRight: 0b3 0c2 0d1'],
    knight: '0b2 0c3 1f4 1g3',
  },
  // the outer end of the seam with seat 2
  '0h4': {
    orthogonal: ['forward: 2a4 2a3 2a2 2a1', 'back: 0h3 0h2 0h1', 'left: 0g4 0f4 0e4 0d4 0c4 0b4 0a4'],
    diagonal: ['backLeft: 0g3 0f2 0e1', 'forwardLeft: 2b4 2c3 2d2 2e1'],
    knight: '0g2 0f3 2c4 2b3',
  },
  // on the seam, next to the centre
  '0c4': {
    orthogonal: ['forward: 1f4 1f3 1f2 1f1', 'right: 0d4 0e4 0f4 0g4 0h4', 'back: 0c3 0c2 0c1', 'left: 0b4 0a4'],
    diagonal: ['forwardRight: 1e4 1d3 1c2 1b1', 'backRight: 0d3 0e2 0f1', 'backLeft: 0b3 0a2', 'forwardLeft: 1g4 1h3'],
    knight: '0b2 0d2 0a3 0e3 1e3 1g3 1d4 1h4 2d4',
  },
  // the two centre cells of seat 0
  '0d4': {
    orthogonal: ['forward: 1e4 1e3 1e2 1e1', 'right: 0e4 0f4 0g4 0h4', 'back: 0d3 0d2 0d1', 'left: 0c4 0b4 0a4'],
    diagonal: [
      'forwardRight: 1d4 1c3 1b2 1a1',
      'forwardRight: 2d4 2c3 2b2 2a1',
      'backRight: 0e3 0f2 0g1',
      'backLeft: 0c3 0b2 0a1',
      'forwardLeft: 1f4 1g3 1h2',
    ],
    knight: '0c2 0e2 0b3 0f3 1d3 1f3 1c4 1g4 2d3 2c4',
  },
  '0e4': {
    orthogonal: ['forward: 2d4 2d3 2d2 2d1', 'right: 0f4 0g4 0h4', 'back: 0e3 0e2 0e1', 'left: 0d4 0c4 0b4 0a4'],
    diagonal: [
      'forwardRight: 2c4 2b3 2a2',
      'backRight: 0f3 0g2 0h1',
      'backLeft: 0d3 0c2 0b1',
      'forwardLeft: 1e4 1f3 1g2 1h1',
      'forwardLeft: 2e4 2f3 2g2 2h1',
    ],
    knight: '0d2 0f2 0c3 0g3 1e3 1f4 2c3 2e3 2b4 2f4',
  },
  // one cell behind the centre: its diagonals pass BESIDE the centre point, so none branches, but the knight has a ninth target
  '0d3': {
    orthogonal: ['forward: 0d4 1e4 1e3 1e2 1e1', 'right: 0e3 0f3 0g3 0h3', 'back: 0d2 0d1', 'left: 0c3 0b3 0a3'],
    diagonal: ['forwardRight: 0e4 2c4 2b3 2a2', 'backRight: 0e2 0f1', 'backLeft: 0c2 0b1', 'forwardLeft: 0c4 1g4 1h3'],
    knight: '0c1 0e1 0b2 0f2 0b4 0f4 1d4 1f4 2d4',
  },
};

describe('3 seats: lines and knight moves equal the lists of the spec', () => {
  const g = geometryForSeats(3);
  for (const [name, expected] of Object.entries(LINES)) {
    it(name, () => {
      const cell = parseCell(name, 3);
      expect(written(g.orthogonalRays[cell])).toEqual(expected.orthogonal);
      expect(written(g.diagonalRays[cell])).toEqual(expected.diagonal);
      expect(sortedNames(g.knights[cell])).toBe(byName(expected.knight));
    });
  }

  it('king moves: corner, seam and centre; the centre cell opposite (0d4 - 2e4) only touches at a point and is no neighbour', () => {
    const king = (name: string): string => sortedNames(g.kings[parseCell(name, 3)]);
    expect(king('0a1')).toBe(byName('0b1 0a2 0b2'));
    expect(king('0a4')).toBe(byName('0a3 0b3 0b4 1h4 1g4'));
    expect(king('0d4')).toBe(byName('0c3 0d3 0e3 0c4 0e4 1d4 1e4 1f4 2d4'));
    expect(king('0e4')).toBe(byName('0d3 0e3 0f3 0d4 0f4 1e4 2c4 2d4 2e4'));
  });

  it('mobility on the empty board is what the diagrams of Green Chess show (spec source S5): rook always 14, knight up to 10, king 9 at the centre', () => {
    for (let cell = 0; cell < 96; cell++) expect(new Set(g.orthogonalRays[cell].flatMap((ray) => ray.cells)).size).toBe(14);
    const withKnightTargets = (count: number): string => names(Array.from({ length: 32 }, (_, cell) => cell).filter((cell) => g.knights[cell].length === count));
    expect(withKnightTargets(9)).toBe('0d3 0e3 0c4 0f4');
    expect(withKnightTargets(10)).toBe('0d4 0e4');
    expect(Math.max(...g.knights.map((targets) => targets.length))).toBe(10);
    expect(g.kings.filter((targets) => targets.length === 9)).toHaveLength(6);
    expect(Math.max(...g.kings.map((targets) => targets.length))).toBe(9);
  });

  it('the start files: every queen file (d) runs into the king file (e) of the seat on the left', () => {
    expect(names(g.orthogonalRays[parseCell('0d1', 3)][0].cells)).toBe('0d2 0d3 0d4 1e4 1e3 1e2 1e1');
    expect(names(g.orthogonalRays[parseCell('0e1', 3)][0].cells)).toBe('0e2 0e3 0e4 2d4 2d3 2d2 2d1');
  });
});

it('5 and 6 seats: a diagonal through the centre goes on in every other half, a file still in exactly one', () => {
  for (const [seats, branches] of [
    [5, '1d4 2d4 3d4 4d4'],
    [6, '1d4 2d4 3d4 4d4 5d4'],
  ] as const) {
    const g = geometryForSeats(seats);
    const d4 = g.neighbours[parseCell('0d4', seats)];
    expect(names(d4.forwardRight)).toBe(branches);
    expect(names(d4.forward)).toBe('1e4');
    expect(names(g.neighbours[parseCell('0e4', seats)].forward)).toBe(`${seats - 1}d4`);
    // The knight does not branch: near the centre it reaches the two halves next to its own, never the far ones.
    expect(sortedNames(g.knights[parseCell('0d4', seats)])).toBe(byName(`0c2 0e2 0b3 0f3 1d3 1f3 1c4 1g4 ${seats - 1}d3 ${seats - 1}c4`));
  }
});

describe.each(ALL)('%i seats: invariants', (seats) => {
  const g = geometryForSeats(seats);
  const cells = Array.from({ length: seats * 32 }, (_, cell) => cell);

  it('neighbours, knights, kings and lines are symmetric, and nothing reaches itself', () => {
    const reach = (rays: readonly Ray[]): Set<number> => new Set(rays.flatMap((ray) => ray.cells));
    const rook = cells.map((cell) => reach(g.orthogonalRays[cell]));
    const bishop = cells.map((cell) => reach(g.diagonalRays[cell]));
    const lopsided: string[] = [];
    for (const table of [g.knights.map((t) => new Set(t)), g.kings.map((t) => new Set(t)), rook, bishop]) {
      for (const cell of cells) {
        for (const target of table[cell]) if (target === cell || !table[target].has(cell)) lopsided.push(`${cellName(cell)}-${cellName(target)}`);
      }
    }
    expect(lopsided).toEqual([]);
  });

  it('every ray is a simple path of neighbours, and only a diagonal from / through a centre cell branches', () => {
    for (const cell of cells) {
      for (const ray of allRays(g, cell)) {
        const path = [cell, ...ray.cells];
        expect(new Set(path).size).toBe(path.length);
        for (let i = 1; i < path.length; i++) expect(g.kings[path[i - 1]]).toContain(path[i]);
      }
      expect(new Set(g.orthogonalRays[cell].map((ray) => ray.direction)).size).toBe(g.orthogonalRays[cell].length);
      const perDirection = new Map<string, Ray[]>();
      for (const ray of g.diagonalRays[cell]) perDirection.set(ray.direction, [...(perDirection.get(ray.direction) ?? []), ray]);
      for (const rays of perDirection.values()) {
        const crosses = rays.some((ray) => [cell, ...ray.cells].some((at, i, path) => i > 0 && isCentreCell(at) && isCentreCell(path[i - 1]) && ownerOf(at) !== ownerOf(path[i - 1])));
        expect(rays).toHaveLength(crosses ? seats - 1 : 1);
      }
    }
  });

  it('a piece reaches a cell by one route only (apart from the shared start of a branching diagonal)', () => {
    for (const cell of cells) {
      const routes = new Map<number, string>();
      for (const ray of allRays(g, cell)) {
        ray.cells.forEach((target, i) => {
          const route = `${ray.direction} ${names(ray.cells.slice(0, i + 1))}`;
          expect(routes.get(target) ?? route).toBe(route);
          routes.set(target, route);
        });
      }
    }
  });

  it('colours: an orthogonal step and a knight move change it, a diagonal keeps it', () => {
    for (const cell of cells) {
      const near = g.neighbours[cell];
      for (const target of [...near.forward, ...near.right, ...near.back, ...near.left, ...g.knights[cell]]) expect(isDark(target)).toBe(!isDark(cell));
      for (const ray of g.diagonalRays[cell]) for (const target of ray.cells) expect(isDark(target)).toBe(isDark(cell));
    }
    expect(isDark(parseCell('0a1', seats))).toBe(true);
    expect(isDark(parseCell('0h1', seats))).toBe(false);
  });

  it(`rotating the board by one seat maps lines, knights and kings onto each other (${seats}-fold symmetry)`, () => {
    const turn = (list: readonly number[]): number[] => list.map((cell) => rotateCell(cell, 1, seats));
    const lines = (rays: readonly Ray[], map: (list: readonly number[]) => readonly number[]): string[] =>
      rays.map((ray) => `${ray.direction}: ${names(map(ray.cells))}`).sort();
    for (const cell of cells) {
      const image = rotateCell(cell, 1, seats);
      expect(lines(allRays(g, cell), turn)).toEqual(lines(allRays(g, image), (list) => list));
      expect(turn(g.knights[cell]).sort((a, b) => a - b)).toEqual(g.knights[image]);
      expect(turn(g.kings[cell]).sort((a, b) => a - b)).toEqual(g.kings[image]);
    }
    let cell = 7;
    for (let i = 0; i < seats; i++) cell = rotateCell(cell, 1, seats);
    expect(cell).toBe(7);
  });
});

const cross = (o: Point, a: Point, b: Point): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const areaOf = (shape: readonly Point[]): number =>
  Math.abs(shape.reduce((sum, p, i) => sum + p.x * shape[(i + 1) % shape.length].y - p.y * shape[(i + 1) % shape.length].x, 0)) / 2;
const close = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-9;

/** Separating axis test for two convex shapes; shapes that only share an edge or a corner do not overlap. */
function overlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i];
      const q = shape[(i + 1) % shape.length];
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      const along = (r: Point): number => cross(p, q, r) / length;
      const [as, bs] = [a.map(along), b.map(along)];
      if (Math.max(...as) <= Math.min(...bs) + 1e-9 || Math.max(...bs) <= Math.min(...as) + 1e-9) return false;
    }
  }
  return true;
}

describe.each([
  [3, 2.598076211353316],
  [5, 2.938926261462366],
  [6, 3],
  [2, 2],
] as const)('%i seats: the drawn cells', (seats, boardArea) => {
  const g = geometryForSeats(seats);

  it('are convex quadrilaterals, all wound the same way', () => {
    for (const quad of g.polygons) {
      expect(quad).toHaveLength(4);
      for (let i = 0; i < 4; i++) expect(cross(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4])).toBeLessThan(-1e-6);
    }
  });

  it('do not overlap and fill the board exactly', () => {
    const pairs: string[] = [];
    for (let a = 0; a < g.cellCount; a++) for (let b = a + 1; b < g.cellCount; b++) if (overlap(g.polygons[a], g.polygons[b])) pairs.push(`${cellName(a)}-${cellName(b)}`);
    expect(pairs).toEqual([]);
    expect(g.polygons.reduce((sum, quad) => sum + areaOf(quad), 0)).toBeCloseTo(boardArea, 9);
    expect(areaOf(g.outline)).toBeCloseTo(boardArea, 9);
  });

  it('agree with the lines: steps cross a shared edge / corner, and a line leaves a cell opposite to where it entered', () => {
    const corners: Point[] = [];
    const ids = g.polygons.map((quad) =>
      quad.map((p) => {
        const known = corners.findIndex((c) => close(c, p));
        return known >= 0 ? known : corners.push(p) - 1;
      }),
    );
    const shared = (a: number, b: number): number[] => ids[a].filter((id) => ids[b].includes(id));
    for (let cell = 0; cell < g.cellCount; cell++) {
      const others = ids.map((_, i) => i).filter((i) => i !== cell);
      const near = g.neighbours[cell];
      const orthogonal = [...near.forward, ...near.right, ...near.back, ...near.left].sort((a, b) => a - b);
      const diagonal = [...near.forwardRight, ...near.backRight, ...near.backLeft, ...near.forwardLeft].sort((a, b) => a - b);
      expect(orthogonal).toEqual(others.filter((other) => shared(cell, other).length === 2));
      expect(diagonal).toEqual(others.filter((other) => shared(cell, other).length === 1 && isDark(other) === isDark(cell)));
      for (const ray of allRays(g, cell)) {
        const path = [cell, ...ray.cells];
        for (let i = 1; i < path.length; i++) {
          const entry = shared(path[i - 1], path[i]);
          // The far side: the two corners not on the entry edge, or the corner opposite to the entry corner.
          const quad = ids[path[i]];
          const exit = entry.length === 2 ? quad.filter((id) => !entry.includes(id)) : [quad[(quad.indexOf(entry[0]) + 2) % 4]];
          if (i + 1 < path.length) expect([...shared(path[i], path[i + 1])].sort()).toEqual([...exit].sort());
          else expect(ids.filter((other, at) => at !== path[i] && exit.every((id) => other.includes(id)) && (exit.length === 2 || (isDark(at) === isDark(path[i]) && shared(at, path[i]).length === 1)))).toEqual([]);
        }
      }
    }
  });

  it('put seat 0 at the bottom with its a-file on the left, and seat 1 clockwise from it', () => {
    const middle = (name: string): Point => {
      const quad = g.polygons[parseCell(name, seats)];
      return { x: quad.reduce((sum, p) => sum + p.x, 0) / 4, y: quad.reduce((sum, p) => sum + p.y, 0) / 4 };
    };
    expect(middle('0a1').x).toBeLessThan(0);
    expect(middle('0h1').x).toBeCloseTo(-middle('0a1').x, 9);
    expect(middle('0d1').y).toBeGreaterThan(middle('0d4').y);
    expect(middle('0d4').y).toBeGreaterThan(0);
    // y grows down, so clockwise on the screen from the bottom is towards the left.
    if (seats > 2) expect(middle('1d1').x).toBeLessThan(0);
  });
});

it('2 seats: the same construction is the ordinary chessboard (plain file / rank arithmetic)', () => {
  const g = geometryForSeats(2);
  const toXY = (cell: number): [number, number] => {
    const [x, y] = [cell % 8, Math.floor((cell % 32) / 8)];
    return cell < 32 ? [x, y] : [7 - x, 7 - y];
  };
  const key = (x: number, y: number): string => `${x},${y}`;
  const slide = (x: number, y: number, dx: number, dy: number): string => {
    const line: string[] = [];
    for (let i = 1; x + dx * i >= 0 && x + dx * i < 8 && y + dy * i >= 0 && y + dy * i < 8; i++) line.push(key(x + dx * i, y + dy * i));
    return line.join(' ');
  };
  const drawn = (rays: readonly Ray[]): string[] => rays.map((ray) => ray.cells.map((cell) => key(...toXY(cell))).join(' ')).sort();
  const plain = (x: number, y: number, directions: number[][]): string[] => directions.map(([dx, dy]) => slide(x, y, dx, dy)).filter(Boolean).sort();
  for (let cell = 0; cell < 64; cell++) {
    const [x, y] = toXY(cell);
    expect(drawn(g.orthogonalRays[cell])).toEqual(plain(x, y, [[0, 1], [1, 0], [0, -1], [-1, 0]]));
    expect(drawn(g.diagonalRays[cell])).toEqual(plain(x, y, [[1, 1], [1, -1], [-1, -1], [-1, 1]]));
    const leaps: string[] = [];
    for (let to = 0; to < 64; to++) {
      const [tx, ty] = toXY(to);
      if (Math.abs(tx - x) * Math.abs(ty - y) === 2) leaps.push(cellName(to));
    }
    expect(sortedNames(g.knights[cell])).toBe(leaps.sort().join(' '));
  }
});
