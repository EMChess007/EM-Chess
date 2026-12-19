import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
// The strip is dense (four cards side by side): its text may grow only 1.2 x with the system font scale (DenseText), and it wraps rather than being cut.
import { DenseText as Text } from './AppText';
import { NowProvider, useNowValue, type NowSource } from './NowClock';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { SEAT_COLORS, SEAT_NAMES, variantOfRules, type FourPlayerClock, type FourPlayerState, type Seat, type SeatConfig } from '../logic/fourPlayer';
import { displayClocksMs, type FourOnlineView } from '../logic/fourPlayerOnline';
import { formatClock, formatClockSeconds, shownClockMs } from '../logic/time';
import { controllerName } from '../logic/fourPlayerBots';
import { describeGain, formatGain, seatStatusOf, type ScoreGain } from '../logic/chaturajiUi';
import { seatMetric, seatMetricText } from '../logic/fourPlayerVariant';
import type { FourSeatLabel } from '../logic/fourPlayerOnlineUi';

/** Below this many seconds an active seat's clock turns red. */
const LOW_TIME_SECONDS = 10;

interface FourPlayerSeatStripProps {
  state: FourPlayerState;
  /** Local games: who controls each seat (Human / the roster bot's name). Omit when `labels` is given. */
  seats?: SeatConfig;
  clock: FourPlayerClock;
  /** Online games: the name under each clock ("Ana (you)", "Bot (Amateur)") and an optional badge ("bot playing", "offline · 32s"). Wins over `seats`. */
  labels?: readonly FourSeatLabel[];
  /** Chaturaji: the points each seat just scored, shown as a "+N" on its card for a moment (from the engine's / server's score, see `useScoreGains`). */
  gains?: readonly ScoreGain[];
  /** Online games (command #73): the clock instant (`useFourPlayerOnlineGame().nowSource`) and the authority view. Each seat's time is then drawn by `LiveSeatTime`, which subscribes to the
   * instant itself, so a tenth turning re-renders that one text and never the screen. Omitted for a local game, whose `clock` prop already changes every 200 ms. */
  live?: { source: NowSource; view: FourOnlineView };
}

interface LiveSeatTimeProps {
  view: FourOnlineView;
  source: NowSource;
  seat: Seat;
  style: StyleProp<TextStyle>;
}

/**
 * One seat's remaining time, online (command #73): the app-wide rule of time.ts `shownClockMs` (whole seconds on the shared tick from 10 s up, so the running clock and the grace countdowns change
 * in one batch a second, #71d; tenths under 10 s at the exact instant) over the authority's clock (`displayClocksMs`). It re-renders only when its TEXT changes.
 */
function LiveSeatTime({ view, source, seat, style }: LiveSeatTimeProps) {
  return (
    <NowProvider value={source}>
      <LiveSeatTimeText view={view} seat={seat} style={style} />
    </NowProvider>
  );
}

function LiveSeatTimeText({ view, seat, style }: Omit<LiveSeatTimeProps, 'source'>) {
  const running = !view.gameOver && !view.state.result && view.state.status[view.state.turn] === 'active' && view.state.turn === seat;
  const text = useNowValue((now) => formatClock(shownClockMs((instant) => displayClocksMs(view, instant)[seat], running ? view.clocksAt : null, now)));
  return <Text style={style}>{text}</Text>;
}

/**
 * One card per seat, side by side, readable at a glance on a phone: colour + name with the score on the right (PIECES LEFT in 4 Player Giveaway, which has no points), the remaining time in
 * large type underneath (omitted for "No time limit"), and who is playing the seat (Human or the roster bot's name; online, the player's
 * name) — or "out" once the seat is eliminated, when its clock is frozen and greyed. The seat to move gets a border in its colour. An
 * online seat can also carry a small badge line (a bot that took over, a player inside the disconnect grace period).
 */
export default function FourPlayerSeatStrip({ state, seats, clock, labels, gains, live }: FourPlayerSeatStripProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const chaturaji = variantOfRules(state.rules) === 'chaturaji';
  return (
    <View style={styles.strip}>
      {([0, 1, 2, 3] as Seat[]).map((seat) => {
        const out = state.status[seat] !== 'active';
        const current = !state.result && state.turn === seat;
        const seconds = clock.seconds[seat];
        const low = clock.enabled && !out && seconds <= LOW_TIME_SECONDS;
        const label = labels?.[seat];
        const playerName = label ? label.name : seats ? controllerName(seats[seat]) : '';
        const badge = !out && label?.badge ? label.badge : null;
        // Chaturaji tells the three kinds of "not playing" apart and flags an attacked king; the other games keep their single word.
        const status = chaturaji ? seatStatusOf(state, seat) : null;
        const outWord = status ? (status.kind === 'walking' ? status.text : 'out') : 'out';
        const attacked = status?.kind === 'attacked';
        const gain = gains?.find((g) => g.seat === seat);
        return (
          <View
            key={seat}
            testID={`seat-${seat}`}
            accessibilityLabel={`${SEAT_NAMES[seat]}, ${playerName}${badge ? `, ${badge}` : ''}, ${seatMetricText(state, seat)}${clock.enabled ? `, ${formatClockSeconds(seconds)} left` : ''}${out ? (status?.kind === 'walking' ? ', out of the game, its king keeps walking' : ', out of the game') : ''}${attacked ? ', king attacked' : ''}${gain ? `, ${describeGain(gain)}` : ''}`}
            style={[styles.card, current && { borderColor: SEAT_COLORS[seat], borderWidth: 2, backgroundColor: colors.background }, out && styles.out]}
          >
            <View style={styles.topRow}>
              <View style={[styles.dot, { backgroundColor: SEAT_COLORS[seat] }]} />
              <Text style={styles.name}>
                {SEAT_NAMES[seat]}
              </Text>
              <Text style={styles.score}>{seatMetric(state, seat)}</Text>
            </View>
            {clock.enabled &&
              (live ? (
                <LiveSeatTime view={live.view} source={live.source} seat={seat} style={[styles.time, low && current && styles.timeLow, out && styles.timeOut]} />
              ) : (
                <Text style={[styles.time, low && current && styles.timeLow, out && styles.timeOut]}>{formatClockSeconds(seconds)}</Text>
              ))}
            <Text style={styles.player}>
              {out ? outWord : playerName}
            </Text>
            {attacked && (
              <Text testID={`seat-${seat}-attacked`} style={styles.attacked}>
                king attacked
              </Text>
            )}
            {badge && (
              <Text style={styles.badge}>
                {badge}
              </Text>
            )}
            {gain && (
              <Text testID={`gain-${seat}`} style={styles.gain} pointerEvents="none">
                {formatGain(gain.points)}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    strip: { flexDirection: 'row', gap: 4, paddingHorizontal: 6, alignSelf: 'stretch' },
    card: {
      flex: 1,
      gap: 1,
      paddingVertical: 4,
      paddingHorizontal: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    out: { opacity: 0.5 },
    // Wraps: when the name and the score no longer fit side by side (a wide font, large text) the score drops to its own line instead of squeezing the name.
    topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 },
    dot: { width: 9, height: 9, borderRadius: 5 },
    name: { flexGrow: 1, flexShrink: 1, fontSize: 12, fontWeight: '700', color: colors.text },
    score: { fontSize: 13, fontWeight: '800', color: colors.text },
    time: { fontSize: 17, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
    timeLow: { color: colors.danger },
    timeOut: { color: colors.textSecondary },
    player: { fontSize: 10, color: colors.textSecondary },
    badge: { fontSize: 9, fontWeight: '700', color: colors.gold },
    attacked: { fontSize: 9, fontWeight: '700', color: colors.mode === 'dark' ? '#ffb74d' : '#b26a00' },
    gain: {
      position: 'absolute',
      top: -9,
      right: 2,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 8,
      overflow: 'hidden',
      fontSize: 12,
      fontWeight: '800',
      color: '#1b1b1b',
      backgroundColor: '#ffd54f',
    },
  });
}
