/**
 * 4-seat FRIEND ROOMS (command #35): the wording and the small decisions the room screen needs, pure (no React, no socket, no clock of its own) so they are tested without a renderer - the twin of
 * `bughouseFriendRoomUi.ts`. The wire contract is `fourPlayerRoomWire.ts`; the server's rules are the backend's one friend-room manager (`friendRooms.ts`).
 */
import type { FourFriendRoomView, FourRoomClosedReason } from './fourPlayerRoomWire';
import { FOUR_ROOM_MAX_MEMBERS } from './fourPlayerRoomWire';
import { variantTitle } from './fourPlayerVariant';
import type { FourVariant } from './fourPlayerWire';
import { multiVariantTitle } from './multiSeatOnlineUi';
import { isMultiVariant, type MultiFriendRoomView, type MultiVariant } from './multiSeatWire';
import { shortenWords } from './wordFit';

/** The longest word of a name a seat's line shows whole on a 320 dp window with the largest text Android offers. */
const ROW_WORD = 16;

/** A friend room of the 4-seat games or of 3, 5 and 6 Player Chess (commands #93, #97): the same view, the same room screen, another number of seats and other event names. */
export type SeatRoomVariant = FourVariant | MultiVariant;
export type SeatRoomView = FourFriendRoomView | MultiFriendRoomView;

export const roomTitle = (variant: SeatRoomVariant): string => (isMultiVariant(variant) ? multiVariantTitle(variant) : variantTitle(variant));

/** How many friends the code is for, by the number of seats. */
const FRIENDS_WORD: Readonly<Record<number, string>> = { 3: 'two', 4: 'three', 5: 'four', 6: 'five' };

/** The seats of the room's game. (A view without the number is a 4-seat one.) */
const seatsOf = ({ maxMembers }: { maxMembers?: number }): number => maxMembers ?? FOUR_ROOM_MAX_MEMBERS;
type Seats = Pick<SeatRoomView, 'members'> & { maxMembers?: number };

/** The host can start once at least one friend is in; bots take every empty seat. */
export const canStartRoom = (room: Pick<SeatRoomView, 'youAre' | 'members'>): boolean => room.youAre === 'host' && room.members.length >= 2;

/** How many seats the bots will take if the host starts now. */
export const botSeatsOf = (room: Seats): number => Math.max(0, seatsOf(room) - room.members.length);

/** "You are the host" / "You joined Ana's room". */
export function roomHeadline(room: Pick<SeatRoomView, 'youAre' | 'hostName' | 'variant' | 'timeControlLabel'> & { maxMembers?: number }): string {
  const game = `${roomTitle(room.variant)} · ${room.timeControlLabel}`;
  return room.youAre === 'host' ? `${game} - send your code to up to ${FRIENDS_WORD[seatsOf(room)] ?? seatsOf(room) - 1} friends.` : `${game} - you joined ${room.hostName}'s room.`;
}

/** The seats of the room as lines: the members first ("You (host)", "Ben"), then "Bot" for every empty seat the bots would take. */
export function roomLines(room: Pick<SeatRoomView, 'youAre'> & Seats, myName?: string): { text: string; bot: boolean }[] {
  const lines = room.members.map((member, index) => {
    const mine = (room.youAre === 'host' && index === 0) || (room.youAre === 'friend' && myName !== undefined && member === myName);
    const name = shortenWords(member, ROW_WORD);
    return { text: index === 0 ? (mine ? `${name} (you, host)` : `${name} (host)`) : mine ? `${name} (you)` : name, bot: false };
  });
  for (let i = 0; i < botSeatsOf(room); i++) lines.push({ text: 'Bot fills this seat', bot: true });
  return lines;
}

export function startText(room: Seats): string {
  const bots = botSeatsOf(room);
  return bots === 0 ? 'Start the game' : `Start - ${bots} bot${bots === 1 ? '' : 's'} fill${bots === 1 ? 's' : ''} the empty seat${bots === 1 ? '' : 's'}`;
}

export const closedText = (reason: FourRoomClosedReason): string => (reason === 'hostLeft' ? 'The host closed the room.' : 'The room expired. Open a new one.');

/** What the share sheet / the clipboard carries. */
export const inviteText = (code: string, title: string): string => `Play ${title} with me on EM-Chess! Open Play > Online > Challenge Friend > Join by Code and enter ${code}.`;
