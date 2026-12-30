import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import fourManifest from '../fourPlayer/MIRRORED_TO_BACKEND.json';
import { validateFourVariant } from '../fourPlayerWire';
import manifest from '../multiSeat/MIRRORED_TO_BACKEND.json';
import {
  MULTI_CLIENT_EVENT_NAMES,
  MULTI_SEATS,
  MULTI_SERVER_EVENT_NAMES,
  MULTI_VARIANTS,
  isMultiVariant,
  validateMultiJoinQueue,
  validateMultiMove,
  validateMultiRoomCreate,
  validateMultiRoomJoin,
  validateMultiVariant,
} from '../multiSeatWire';
import { TIME_CONTROLS } from '../timeControls';

/**
 * The contract of 3, 5 and 6 Player Chess Online (commands #92, #97; MULTISEAT_SPEC.md sections 16, 20) and the list of files the backend copies. The backend checks its copy against these sources in its own CI
 * (`npm run sync:multiseat -- --check`); what would only break there - an import the server cannot have - fails HERE, where the mistake is made. The server's behaviour is tested in the backend.
 */
const LOGIC = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(LOGIC, rel), 'utf8').replace(/\r\n/g, '\n');
const TC = { initialSeconds: 600, incrementSeconds: 5 };

describe('the protocol', () => {
  it('has exactly these events, all multi_*: no name in common with the other families', () => {
    expect([...MULTI_CLIENT_EVENT_NAMES]).toEqual([
      'multi_join_queue',
      'multi_leave_queue',
      'multi_make_move',
      'multi_resign',
      'multi_rejoin',
      'multi_send_chat',
      'multi_list_active_games',
      'multi_spectate_game',
      'multi_stop_spectating',
      'multi_room_create',
      'multi_room_join',
      'multi_room_leave',
      'multi_room_start',
    ]);
    expect([...MULTI_SERVER_EVENT_NAMES]).toEqual([
      'multi_queue_update',
      'multi_match_found',
      'multi_state',
      'multi_seat_update',
      'multi_game_over',
      'multi_chat_message',
      'multi_seat_taken_over',
      'multi_room_update',
      'multi_room_closed',
    ]);
    expect(MULTI_SEATS).toEqual({ threePlayer: 3, fivePlayer: 5, sixPlayer: 6 });
    expect([...MULTI_VARIANTS]).toEqual(['threePlayer', 'fivePlayer', 'sixPlayer']);
  });

  it('threePlayer, fivePlayer and sixPlayer are the only variants here (command #97), and none is a variant of the 4-seat family', () => {
    for (const variant of ['threePlayer', 'fivePlayer', 'sixPlayer']) {
      expect(validateMultiVariant(variant)).toEqual({ ok: true, value: variant });
      expect(isMultiVariant(variant)).toBe(true);
      expect(validateFourVariant(variant).ok, variant).toBe(false);
    }
    for (const other of [undefined, null, '', 'ffa', 'giveaway', 'chaturaji', 'bughouse', 'classic', 'chess960', 'fourPlayer', 'twoPlayer', 'toString', 3, 5, 6, {}, ['threePlayer'], ['sixPlayer']]) {
      expect(validateMultiVariant(other), String(other)).toEqual({ ok: false, error: 'Unknown game mode.' });
      expect(isMultiVariant(other), String(other)).toBe(false);
    }
  });

  it('the queue and a friend room take every control of the app\'s list and no other', () => {
    expect(TIME_CONTROLS).toHaveLength(21);
    for (const { initialSeconds, incrementSeconds } of TIME_CONTROLS) {
      for (const variant of ['threePlayer', 'fivePlayer', 'sixPlayer']) {
        const value = { variant, timeControl: { initialSeconds, incrementSeconds } };
        expect(validateMultiJoinQueue(value)).toEqual({ ok: true, value });
        expect(validateMultiRoomCreate(value)).toEqual({ ok: true, value });
      }
    }
    for (const timeControl of [undefined, {}, { initialSeconds: 59, incrementSeconds: 0 }, { initialSeconds: 0, incrementSeconds: 3 }, { initialSeconds: 600, incrementSeconds: 31 }])
      expect(validateMultiJoinQueue({ variant: 'threePlayer', timeControl }).ok, JSON.stringify(timeControl)).toBe(false);
    expect(validateMultiJoinQueue({ variant: 'threePlayer', timeControl: TC, timeControlLabel: '10 | 5', extra: 1 })).toEqual({ ok: true, value: { variant: 'threePlayer', timeControl: TC, timeControlLabel: '10 | 5' } });
    for (const timeControlLabel of [5, 'x'.repeat(41)]) expect(validateMultiJoinQueue({ variant: 'threePlayer', timeControl: TC, timeControlLabel }).ok).toBe(false);
  });

  it('a move is the engine\'s move text on a board of 3, 5 or 6 (a seat that is not there is no legal move of the room\'s game); legality is the engine\'s business', () => {
    for (const move of ['0d2-0d4', '1b2-1b1=Q', '0b2-2c3', '3a2-3a3', '4e2-4e4', '5h2-4h1=Q']) expect(validateMultiMove({ roomId: 'r', move, more: 1 })).toEqual({ ok: true, value: { roomId: 'r', move } });
    for (const move of [undefined, 7, '', 'e2-e4', '6a1-6a2', '0a5-0a4', '0d2-0d4=K', '0d2-0d4 ', 'x'.repeat(9999)]) expect(validateMultiMove({ roomId: 'r', move }).ok, String(move).slice(0, 20)).toBe(false);
    for (const roomId of [undefined, '', 5, 'r'.repeat(65)]) expect(validateMultiMove({ roomId, move: '0d2-0d4' }).ok).toBe(false);
    expect(validateMultiMove(null).ok).toBe(false);
  });

  it('a friend-room code is read as in the other families; a bad one gets the one sentence', () => {
    expect(validateMultiRoomJoin({ code: ' abc-d23 ' })).toEqual({ ok: true, value: { code: 'ABCD23' } });
    for (const value of [null, {}, { code: 5 }, { code: 'ABC' }, { code: 'ABCDE0' }]) expect(validateMultiRoomJoin(value)).toEqual({ ok: false, error: 'That code was not found or has expired.' });
  });
});

describe('the files the backend copies', () => {
  const listed = new Set(manifest.files);
  const importsOf = (rel: string) => [...read(rel).matchAll(/(?:from|import|import\(|require\()\s*'([^']+)'/g)].map((match) => match[1]);
  const resolve = (from: string, specifier: string) => `${posix.normalize(posix.join(posix.dirname(from), specifier))}.ts`;

  it('are the engine, the bot and the wire contract; every one exists; none belongs to the 4 Player list', () => {
    expect(manifest.files).toEqual(['multiSeat/geometry.ts', 'multiSeat/state.ts', 'multiSeat/moves.ts', 'multiSeat/game.ts', 'multiSeat/bot.ts', 'multiSeatWire.ts']);
    for (const rel of manifest.files) expect(existsSync(join(LOGIC, rel)), rel).toBe(true);
    expect(fourManifest.files.filter((rel) => listed.has(rel))).toEqual([]);
  });

  it('import only each other, and the wire also the two mirrored 4 Player wire files', () => {
    for (const rel of manifest.files) {
      const outside = importsOf(rel).filter((specifier) => !listed.has(resolve(rel, specifier)));
      expect(outside, rel).toEqual(rel === 'multiSeatWire.ts' ? ['./fourPlayerWire', './fourPlayerRoomWire'] : []);
    }
    for (const rel of ['fourPlayerWire.ts', 'fourPlayerRoomWire.ts']) expect(fourManifest.files).toContain(rel);
  });
});
