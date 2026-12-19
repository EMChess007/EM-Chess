import { memo } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import type { ClockStore } from '../logic/clockStore';
import { formatTime } from '../logic/time';
import type { PieceColor } from '../types/chess';
import { Text } from './AppText';
import { NowProvider, useNowValue } from './NowClock';

/**
 * One 2-player clock line ("White: 4:59", with the active styling the screen passes), drawn from the clock store (logic/clockStore.ts, command #72). It subscribes through the SAME
 * `NowProvider` + `useNowValue` as the Bughouse clocks (#71c), so it re-renders only when the TEXT it draws changes (whole seconds: at most once a second) and never because its
 * screen did.
 */
interface ClockTextProps {
  store: ClockStore;
  color: PieceColor;
  /** The name before the time: "White", "You", "Opponent". */
  label: string;
  /** False for a game with no clock: the label alone is drawn. */
  showTime: boolean;
  style?: StyleProp<TextStyle>;
  /** Drawn after the time (Three-check's " · Checks: 1/3"). */
  suffix?: string;
}

function ClockLine({ store, color, label, showTime, style, suffix }: ClockTextProps) {
  const time = useNowValue((): string => (showTime ? `: ${formatTime(store.getSeconds(color))}` : ''));
  return (
    <Text style={style}>
      {label}
      {time}
      {suffix ?? ''}
    </Text>
  );
}

const ClockText = memo(function ClockText(props: ClockTextProps) {
  return (
    <NowProvider value={props.store}>
      <ClockLine {...props} />
    </NowProvider>
  );
});

export default ClockText;
