import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { type CapablancaLandscapeLayout, type Insets, type Rect, BUTTON_ROW_HEIGHT, PANEL_GAP, panelContentHeight } from '../logic/capablancaLandscapeLayout';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';

export interface LandscapeButton {
  key: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}

interface CapablancaLandscapeViewProps {
  layout: CapablancaLandscapeLayout;
  insets: Insets;
  title: string;
  onExit: () => void;
  /** The two clocks, in the order the board shows their players (top player first). */
  clocks: [ReactNode, ReactNode];
  /** Each player's captured pieces and "+N" (command #79b), in the clocks' order: drawn in the cell under that player's clock. */
  captured: [ReactNode, ReactNode];
  statusText: string;
  statusOver: boolean;
  reviewing: boolean;
  moves: string[];
  selectedIndex: number;
  autoScroll: boolean;
  onSelectMove: (index: number) => void;
  /** Six buttons, two rows of three. */
  buttons: LandscapeButton[];
  board: ReactNode;
  overlays?: ReactNode;
}

/** A rectangle of the layout (window coordinates) as an absolute style inside `origin` (the parent's top-left corner, window coordinates). */
const at = (r: Rect, origin: { x: number; y: number }) => ({ position: 'absolute' as const, left: r.x - origin.x, top: r.y - origin.y, width: r.width, height: r.height });

/**
 * Capablanca C3 (command #78): the landscape game screen. Every region is drawn at the rectangle logic/capablancaLandscapeLayout.ts gives it, so nothing can
 * overlap or leave the window (capablancaLandscape.dom.test.tsx reads these rectangles back from the rendered styles). The screen's own frame is the app's root
 * frame (SideInsetsFrame: the side and bottom insets are already padding), so its origin in window coordinates is (insets.left, 0).
 */
export default function CapablancaLandscapeView(props: CapablancaLandscapeViewProps) {
  const { layout, insets } = props;
  const colors = useAppColors();
  const styles = createStyles(colors);
  const screenOrigin = { x: insets.left, y: 0 };
  const panelOrigin = { x: layout.panel.x, y: layout.panel.y };
  const contentHeight = panelContentHeight(layout);

  const sections = (
    <>
      <View style={[at(layout.header, panelOrigin), styles.header]} testID="capablanca-header">
        <Pressable style={styles.menuButton} onPress={props.onExit} accessibilityRole="button" testID="capablanca-menu">
          <Text style={styles.menuText} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
            ‹ Menu
          </Text>
        </Pressable>
        <Text style={styles.title} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
          {props.title}
        </Text>
      </View>
      <View style={[at(layout.clocks, panelOrigin), styles.clocks]} testID="capablanca-clocks">
        <View style={styles.clockCell}>{props.clocks[0]}</View>
        <View style={styles.clockCell}>{props.clocks[1]}</View>
      </View>
      <View style={[at(layout.captured, panelOrigin), styles.clocks]} testID="capablanca-captured">
        <CapturedCell testID="capablanca-captured-top" styles={styles}>
          {props.captured[0]}
        </CapturedCell>
        <CapturedCell testID="capablanca-captured-bottom" styles={styles}>
          {props.captured[1]}
        </CapturedCell>
      </View>
      <View style={[at(layout.status, panelOrigin), styles.statusBox]} testID="capablanca-status-box">
        <Text style={[styles.status, props.statusOver && styles.statusOver]} testID="capablanca-status" maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
          {props.reviewing ? `${props.statusText} · reviewing` : props.statusText}
        </Text>
      </View>
      <View style={[at(layout.moveList, panelOrigin), styles.moveListBox]} testID="capablanca-move-list">
        <MoveColumn moves={props.moves} selectedIndex={props.selectedIndex} autoScroll={props.autoScroll} onSelectMove={props.onSelectMove} styles={styles} />
      </View>
      <View style={[at(layout.buttons, panelOrigin), styles.buttons]} testID="capablanca-buttons">
        {[props.buttons.slice(0, 3), props.buttons.slice(3, 6)].map((row, r) => (
          <View key={r} style={styles.buttonRow}>
            {row.map((b) => (
              <Pressable
                key={b.key}
                style={[styles.button, b.disabled && styles.buttonDisabled]}
                onPress={b.onPress}
                disabled={b.disabled}
                accessibilityRole="button"
                testID={b.testID ?? `capablanca-${b.key}`}
              >
                <Text style={styles.buttonText} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
                  {b.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </>
  );

  return (
    <View style={styles.container} testID="capablanca-landscape">
      <View style={at(layout.board, screenOrigin)} testID="capablanca-board-frame">
        {props.board}
      </View>
      {layout.scroll ? (
        <ScrollView style={at(layout.panel, screenOrigin)} contentContainerStyle={{ height: contentHeight }} testID="capablanca-panel">
          {sections}
        </ScrollView>
      ) : (
        <View style={at(layout.panel, screenOrigin)} testID="capablanca-panel">
          {sections}
        </View>
      )}
      {props.overlays}
    </View>
  );
}

type Styles = ReturnType<typeof createStyles>;

/**
 * One player's captured pieces (command #79b): one line that scrolls sideways inside its cell and follows the newest capture (the "+N" is at the end), so a
 * long row is never drawn over the status line and never hidden.
 */
function CapturedCell({ testID, styles, children }: { testID: string; styles: Styles; children: ReactNode }) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.capturedCell}
      contentContainerStyle={styles.capturedContent}
      onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

/** The move list of the panel: the moves wrap like a line of text and the column SCROLLS (it never grows past its rectangle); it follows the last move unless reviewing. */
function MoveColumn({ moves, selectedIndex, autoScroll, onSelectMove, styles }: { moves: string[]; selectedIndex: number; autoScroll: boolean; onSelectMove: (index: number) => void; styles: Styles }) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    if (autoScroll) scrollRef.current?.scrollToEnd({ animated: true });
  }, [moves.length, autoScroll]);
  return (
    <ScrollView ref={scrollRef} style={styles.moveScroll} contentContainerStyle={styles.moveContent} testID="capablanca-move-scroll">
      {moves.length === 0 ? (
        <Text style={styles.moveEmpty} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
          No moves yet
        </Text>
      ) : (
        moves.map((san, i) => (
          <View key={i} style={styles.moveWrap}>
            {i % 2 === 0 && (
              <Text style={styles.moveNumber} testID={`movelist-number-${i}`} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
                {i / 2 + 1}.
              </Text>
            )}
            <Pressable compact testID={`movelist-san-${i}`} hitSlop={MOVE_HIT_SLOP} onPress={() => onSelectMove(i)} style={[styles.moveButton, i === selectedIndex && styles.moveButtonSelected]}>
              <Text style={[styles.moveText, i === selectedIndex && styles.moveTextSelected]} maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}>
                {san}
              </Text>
            </Pressable>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const MOVE_HIT_SLOP = { top: 6, bottom: 6, left: 2, right: 2 };

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    menuButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    menuText: { fontSize: 14, fontWeight: '600', color: colors.text },
    title: { flexShrink: 1, fontSize: 13, color: colors.textSecondary },
    clocks: { flexDirection: 'row', gap: 8 },
    clockCell: { flex: 1, justifyContent: 'center' },
    // A long row of captures scrolls sideways inside its cell, never drawn over the status line below (the layout's no-overlap rule).
    capturedCell: { flex: 1 },
    capturedContent: { alignItems: 'center' },
    statusBox: { justifyContent: 'center' },
    status: { fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'center' },
    statusOver: { color: colors.accent },
    moveListBox: { borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', backgroundColor: colors.mode === 'dark' ? '#1a1712' : '#faf6ee' },
    moveScroll: { flex: 1 },
    moveContent: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', padding: 6, gap: 2 },
    moveEmpty: { fontSize: 13, color: colors.textMuted },
    moveWrap: { flexDirection: 'row', alignItems: 'center' },
    moveNumber: { fontSize: 13, lineHeight: 18, color: colors.textSecondary, marginLeft: 4, marginRight: 2 },
    moveButton: { justifyContent: 'center', paddingVertical: 2, paddingHorizontal: 5, borderRadius: 4 },
    moveButtonSelected: { backgroundColor: colors.buttonBackground },
    moveText: { fontSize: 13, lineHeight: 18, color: colors.text, fontWeight: '600' },
    moveTextSelected: { color: '#fff' },
    buttons: { gap: PANEL_GAP },
    buttonRow: { flexDirection: 'row', gap: PANEL_GAP, height: BUTTON_ROW_HEIGHT },
    button: {
      flex: 1,
      minHeight: BUTTON_ROW_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
      borderRadius: 8,
      borderWidth: 1,
      backgroundColor: colors.mode === 'dark' ? '#3a3120' : '#f0d9b5',
      borderColor: colors.mode === 'dark' ? '#6b5a3a' : '#b58863',
    },
    buttonDisabled: { opacity: 0.45 },
    buttonText: { fontSize: 13, fontWeight: '600', color: colors.mode === 'dark' ? '#f0e6d2' : '#3a2618', textAlign: 'center' },
  });
}
