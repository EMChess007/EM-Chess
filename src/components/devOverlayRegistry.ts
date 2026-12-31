import type { ComponentType } from 'react';
import type { TouchDebugOverlayProps } from './TouchDebugOverlay';

/**
 * Where the DEV-ONLY touch-debug overlay (TouchDebugOverlay.tsx) is handed to the screens. Nothing here imports the overlay's code: it is registered by `src/dev/registerTouchDebug.ts`, which App.tsx
 * `require`s inside `if (__DEV__)` only. In a release bundle `__DEV__` is the literal false, that `require` is dead code and neither the overlay nor its registration is bundled, so
 * `getTouchDebugOverlay()` is null for ever there and the in-game switch never shows. (`bughouseTouchDebug.test.ts` scans that nothing else imports the overlay.)
 */
let registered: ComponentType<TouchDebugOverlayProps> | null = null;

export function registerTouchDebugOverlay(component: ComponentType<TouchDebugOverlayProps>): void {
  registered = component;
}

export function getTouchDebugOverlay(): ComponentType<TouchDebugOverlayProps> | null {
  return registered;
}

/**
 * The same pattern for the Android end-to-end run's state probe (command #30, `src/dev/E2eStateProbe.tsx`): registered by `src/dev/registerE2e.ts` (index.ts `require`s it inside `if (__DEV__)`),
 * and null in a release build and in a development build that is not the end-to-end build. A board renders it when it is not null (`e2eStateProbe.test.ts` scans that nothing imports the probe).
 */
export interface E2eStateProbeProps {
  /** Names the board: "board-2p", "board-A", "board-B". */
  channel: string;
  /** The facts about the board the driver reads (position, side to move, selection ...). */
  state: Record<string, unknown>;
  /** The board's container, to measure its rectangle on the screen. */
  rectOf?: { current: { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null };
}
let registeredProbe: ComponentType<E2eStateProbeProps> | null = null;

export function registerE2eStateProbe(component: ComponentType<E2eStateProbeProps>): void {
  registeredProbe = component;
}

export function getE2eStateProbe(): ComponentType<E2eStateProbeProps> | null {
  return registeredProbe;
}

/**
 * The end-to-end build's performance probe (command #33, `src/dev/e2ePerf.ts`): the time from an input to the committed state and to the drawn frame, and the lateness of the JavaScript
 * thread. Null in a release build and in a development build that is not the end-to-end build; every call site is `getE2ePerf()?.start(...)`.
 */
export interface E2ePerfHook {
  start: (kind: string, channel: string) => void;
  end: (channel: string) => void;
  /** The board of the channel was rendered and committed (command #97b); `changed`: with another state. Counted, so a failed accessibility dump can say how busy the screen was. */
  rendered: (channel: string, changed: boolean) => void;
}
let registeredPerf: E2ePerfHook | null = null;

export function registerE2ePerf(perf: E2ePerfHook): void {
  registeredPerf = perf;
}

export function getE2ePerf(): E2ePerfHook | null {
  return registeredPerf;
}

/**
 * The end-to-end build's report of a one-off notice (command #35b): "the cancelled-premove line is on the screen / is gone", with the instant the driver hears it, so the run can time the line
 * (it must go at the next move or within 5 s, CHECKLIST 21) without a slow accessibility dump. Null in a release build and in a development build that is not the end-to-end build; the one
 * call site is `useE2eNoticeReport` (`getE2eNotice()?.(...)`).
 */
export type E2eNoticeHook = (name: string, shown: boolean) => void;
let registeredNotice: E2eNoticeHook | null = null;

export function registerE2eNotice(hook: E2eNoticeHook): void {
  registeredNotice = hook;
}

export function getE2eNotice(): E2eNoticeHook | null {
  return registeredNotice;
}

/**
 * The end-to-end build's report of the Bughouse clocks (command #69, `src/dev/e2eBughouseClocks.ts`): which boards' clocks run and the ms left per seat, so the driver can print them next to
 * a "could not get idle state". Null in a release build and in a development build that is not the end-to-end build; the one call site is BughouseGameScreen (`getE2eBughouseClocks()`).
 */
export type E2eBughouseClockHook = (match: { readonly clocks: readonly { remainingMs: number; runningSince: number | null; startSeq: number }[]; readonly result: unknown }, nowMs: number) => void;
let registeredClocks: E2eBughouseClockHook | null = null;

export function registerE2eBughouseClocks(hook: E2eBughouseClockHook): void {
  registeredClocks = hook;
}

export function getE2eBughouseClocks(): E2eBughouseClockHook | null {
  return registeredClocks;
}

/**
 * The end-to-end build's report of the moves an online Capablanca screen has applied, ply by ply (command #84c), so the driver compares the phone with the opponent and the spectator at the
 * same ply. Null in every other build; the one call site is `useE2eOnlineGameReport`.
 */
export interface E2eOnlineGameState {
  session: number;
  connected: boolean;
  startFen: string;
  fen: string;
  moves: { ply: number; san: string; fen: string; at: number }[];
}
export type E2eOnlineGameHook = (game: E2eOnlineGameState) => void;
let registeredOnlineGame: E2eOnlineGameHook | null = null;

export function registerE2eOnlineGame(hook: E2eOnlineGameHook | null): void {
  registeredOnlineGame = hook;
}

export function getE2eOnlineGame(): E2eOnlineGameHook | null {
  return registeredOnlineGame;
}

/** The end-to-end build's counter of gesture events (a board's responder granted / released / resolved a tap): the driver compares them with what it injected. Null everywhere else. */
export type E2eGestureCounter = (channel: string, event: string, extra?: Record<string, unknown>) => void;
let registeredCounter: E2eGestureCounter | null = null;

export function registerE2eGestureCounter(counter: E2eGestureCounter): void {
  registeredCounter = counter;
}

export function getE2eGestureCounter(): E2eGestureCounter | null {
  return registeredCounter;
}
