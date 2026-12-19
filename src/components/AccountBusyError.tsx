import { useEffect, useState } from 'react';
import { type StyleProp, StyleSheet, type TextStyle, View } from 'react-native';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { accountBusyOffer, isAccountBusyPlaying, type AccountBusyOffer, type FindSavedGame } from '../logic/accountBusy';

/**
 * A screen's error line, as the server words it - plus, for "This account is already playing a game on another device", what frees the seat (logic/accountBusy.ts):
 * "Return to your game" when this device has the game's rejoin record, else how to free it. Any other error is shown exactly as before.
 */
export default function AccountBusyError({
  error,
  style,
  findSavedGame,
  testID,
}: {
  error: string;
  style: StyleProp<TextStyle>;
  findSavedGame?: FindSavedGame;
  /** The error line's own testID (the screens' existing ids stay on the sentence itself: command #70c). */
  testID?: string;
}) {
  const busy = isAccountBusyPlaying(error);
  const [offer, setOffer] = useState<AccountBusyOffer | null>(null);
  useEffect(() => {
    if (!busy) {
      setOffer(null);
      return;
    }
    let live = true;
    (findSavedGame ? findSavedGame() : Promise.resolve(null))
      .catch(() => null)
      .then((rejoin) => {
        if (live) setOffer(accountBusyOffer(rejoin));
      });
    return () => {
      live = false;
    };
  }, [busy, error, findSavedGame]);

  return (
    <View testID="account-busy-error">
      <Text style={style} testID={testID}>
        {error}
      </Text>
      {busy && offer?.kind === 'help' && (
        <Text style={style} testID="account-busy-help">
          {offer.text}
        </Text>
      )}
      {busy && offer?.kind === 'rejoin' && (
        <Pressable accessibilityRole="button" accessibilityLabel={offer.label} testID="account-busy-rejoin" style={styles.button} onPress={offer.rejoin}>
          <Text style={styles.buttonText}>{offer.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { alignSelf: 'center', marginTop: 8, paddingVertical: 10, paddingHorizontal: 18, borderRadius: 8, backgroundColor: '#2e7d32' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
