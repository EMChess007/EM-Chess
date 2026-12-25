import { useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { BODY_MAX_FONT_SIZE_MULTIPLIER, DEFAULT_FONT_SIZE, DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';
import { MIN_WORD_SCALE, minButtonWidth, rulerText, wordScale, widestWordOf } from '../logic/wordFit';

interface WordRulerProps {
  label: string;
  style: StyleProp<TextStyle>;
  maxFontSizeMultiplier: number;
  onWidestWord: (width: number) => void;
}

/** Measures the label's widest word in the font that draws it. Takes no room, is not seen, not touched and not read aloud. */
function WordRuler({ label, style, maxFontSizeMultiplier, onWidestWord }: WordRulerProps) {
  return (
    <View style={styles.rulerFrame} pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.rulerPage}>
        <Text style={[style, styles.ruler]} maxFontSizeMultiplier={maxFontSizeMultiplier} onLayout={(e: LayoutChangeEvent) => onWidestWord(widestWordOf(e.nativeEvent.layout.width))}>
          {rulerText(label)}
        </Text>
      </View>
    </View>
  );
}

/** The label's own font size times `scale`, in tenths of a dp, rounded down. */
const scaledSize = (style: StyleProp<TextStyle>, scale: number): TextStyle | null =>
  scale === 1 ? null : { fontSize: Math.floor((StyleSheet.flatten(style)?.fontSize ?? DEFAULT_FONT_SIZE) * scale * 10) / 10 };

interface FitTextProps {
  children: string;
  style: StyleProp<TextStyle>;
  maxFontSizeMultiplier?: number;
  /** The smallest the text gets, as a fraction of its own size. */
  floor?: number;
}

/** A label that takes the width it is given and never breaks inside a word (command #91): it wraps between words, and a word that is too wide makes the whole label a little smaller. */
export default function FitText({ children, style, maxFontSizeMultiplier = BODY_MAX_FONT_SIZE_MULTIPLIER, floor = MIN_WORD_SCALE }: FitTextProps) {
  const [widest, setWidest] = useState(0);
  const [room, setRoom] = useState(0);
  return (
    <View style={styles.room} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
      <Text style={[style, scaledSize(style, wordScale(widest, room, floor))]} maxFontSizeMultiplier={maxFontSizeMultiplier}>
        {children}
      </Text>
      <WordRuler label={children} style={style} maxFontSizeMultiplier={maxFontSizeMultiplier} onWidestWord={setWidest} />
    </View>
  );
}

interface FitButtonProps {
  label: string;
  onPress: () => void;
  style: StyleProp<ViewStyle>;
  textStyle: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

/**
 * A button in a wrapping row of buttons (the Play menu's cards). As `FitText`, and it also tells the row how narrow it may get: the width of its widest word at the smallest size. A row that cannot
 * give every button that much breaks into two lines of buttons. Growth with the system font scale is capped (dense control, 1.2 x); the height is the text's, never fixed.
 */
export function FitButton({ label, onPress, style, textStyle, testID, accessibilityLabel }: FitButtonProps) {
  const [widest, setWidest] = useState(0);
  const [room, setRoom] = useState(0);
  const flat = StyleSheet.flatten(style) ?? {};
  const padding = 2 * (Number(flat.paddingHorizontal ?? flat.padding ?? 0) + Number(flat.borderWidth ?? 0));
  const minWidth = Math.max(Number(flat.minWidth ?? 0), minButtonWidth(widest, padding));
  return (
    <Pressable testID={testID} accessibilityLabel={accessibilityLabel} style={[style, minWidth > 0 && { minWidth }]} onPress={onPress}>
      <View style={styles.room} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
        <Text style={[textStyle, scaledSize(textStyle, wordScale(widest, room))]} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
          {label}
        </Text>
      </View>
      <WordRuler label={label} style={textStyle} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER} onWidestWord={setWidest} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  room: { alignSelf: 'stretch' },
  // The frame has no size and hides what is in it; the page inside is wide enough for any word, so the ruler is as wide as its widest line.
  rulerFrame: { position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', opacity: 0 },
  rulerPage: { position: 'absolute', left: 0, top: 0, width: 4000, alignItems: 'flex-start' },
  ruler: { textAlign: 'left' },
});
