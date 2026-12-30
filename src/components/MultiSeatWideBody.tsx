import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { WIDE_MARGIN, ZOOM_BUTTON, type WideLayout } from '../logic/multiSeatZoom';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import type { BoardZoom } from '../logic/useBoardZoom';
import { Pressable } from './AppPressable';
import { DenseText, Text } from './AppText';
import FitText from './FitText';

interface MultiSeatWideBodyProps {
  layout: WideLayout;
  /** The status bar's height: this screen has no ScreenHeader, which adds it on the others. */
  topInset: number;
  zoom: BoardZoom;
  title: string;
  subtitle: string;
  onExit: () => void;
  /** What the button above the panel says: a spectator goes back to the list, not to the menu. */
  backLabel?: string;
  board: ReactNode;
  /** The side panel under its title; the move list in it takes the room that is left. */
  panel: ReactNode;
}

/**
 * The game screen of 5 and 6 players (command #94, decision Q7 (b)): the window is locked to LANDSCAPE while this is mounted and portrait comes back after it, as in Capablanca. The zoom buttons, the
 * board at full height, a side panel that scrolls. The three keep their order and identity in a portrait window (a refused lock, the moment before the rotation), only one under the other.
 */
export default function MultiSeatWideBody({ layout: { landscape, frame, frameAt, panelWidth }, topInset, zoom, title, subtitle, onExit, backLabel = '‹ Menu', board, panel }: MultiSeatWideBodyProps) {
  useLandscapeLock(title);
  const styles = createStyles(useAppColors());
  const button = (label: string, name: string, onPress: () => void, enabled: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ disabled: !enabled }} disabled={!enabled} style={[styles.zoomButton, !enabled && styles.disabled]} onPress={onPress}>
      <DenseText style={styles.zoomText}>{label}</DenseText>
    </Pressable>
  );
  return (
    <View testID="wide-body" style={[styles.body, { paddingTop: topInset + WIDE_MARGIN, flexDirection: landscape ? 'row' : 'column' }]}>
      <View testID="zoom-buttons" style={[styles.zoomButtons, landscape ? null : { flexDirection: 'row', height: frameAt.y - topInset - 2 * WIDE_MARGIN }]}>
        {button('+', 'Zoom in', zoom.zoomIn, zoom.canZoomIn)}
        {button('−', 'Zoom out', zoom.zoomOut, zoom.canZoomOut)}
        {button('Fit', 'Show the whole board', zoom.fit, zoom.canZoomOut)}
      </View>
      <View style={{ width: frame.width, height: frame.height }}>{board}</View>
      <ScrollView testID="side-panel" style={landscape ? { width: panelWidth, flexGrow: 0 } : styles.panelBelow} contentContainerStyle={styles.panel}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" style={styles.menuButton} onPress={onExit}>
            <Text style={styles.menuText}>{backLabel}</Text>
          </Pressable>
          <View style={styles.titleBlock}>
            <FitText style={styles.title} floor={0.6}>
              {title}
            </FitText>
            <DenseText style={styles.subtitle}>{subtitle}</DenseText>
          </View>
        </View>
        {panel}
      </ScrollView>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    body: { flex: 1, gap: WIDE_MARGIN, paddingHorizontal: WIDE_MARGIN, paddingBottom: WIDE_MARGIN },
    zoomButtons: { gap: 10 },
    zoomButton: {
      width: ZOOM_BUTTON,
      height: ZOOM_BUTTON,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    disabled: { opacity: 0.4 },
    zoomText: { fontSize: 16, fontWeight: '700', color: colors.text },
    panelBelow: { flex: 1, alignSelf: 'stretch' },
    panel: { flexGrow: 1, gap: 6 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    menuButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
    menuText: { fontSize: 15, color: colors.text },
    titleBlock: { flex: 1 },
    title: { fontSize: 17, fontWeight: '700', color: colors.text },
    subtitle: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  });
}
