import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import Piece from './Piece';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { capablancaRulesSheet } from '../logic/capablancaRules';
import { capablancaVariantName, type CapablancaVariant } from '../logic/capablancaGame';
import { useActivePieceTheme } from '../logic/themeHooks';

interface CapablancaRulesSheetProps {
  variant: CapablancaVariant;
  visible: boolean;
  onClose: () => void;
}

const LEGEND_PIECE_SIZE = 44;

/** The Capablanca / Capablanca Random "how to play" sheet (text: capablancaRulesSheet). Its legend draws the real archbishop and chancellor of the ACTIVE piece theme. */
export default function CapablancaRulesSheet({ variant, visible, onClose }: CapablancaRulesSheetProps) {
  const colors = useAppColors();
  const insets = useSafeAreaInsets();
  const pieceTheme = useActivePieceTheme();
  const styles = createStyles(colors);
  const title = `${capablancaVariantName(variant)} rules`;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, { paddingTop: 16 + insets.top, paddingBottom: 16 + insets.bottom, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
        {visible && (
          <View style={styles.sheet} accessibilityViewIsModal accessibilityLabel={title}>
            <Text style={styles.title}>{title}</Text>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
              <View style={styles.legend}>
                {(['a', 'c'] as const).map((type) => (
                  <View key={type} style={styles.legendItem}>
                    <View style={styles.legendPieces}>
                      {(['w', 'b'] as const).map((color) => (
                        <View key={color} style={styles.legendCell}>
                          <Piece piece={{ type, color }} images={pieceTheme.images} size={LEGEND_PIECE_SIZE} />
                        </View>
                      ))}
                    </View>
                    <Text style={styles.legendLabel}>{type === 'a' ? 'Archbishop (A)' : 'Chancellor (C)'}</Text>
                  </View>
                ))}
              </View>
              {capablancaRulesSheet(variant).map((section) => (
                <View key={section.title} style={styles.section}>
                  <Text style={styles.sectionTitle}>{section.title}</Text>
                  {section.lines.map((line) => (
                    <Text key={line} style={styles.line}>
                      {line}
                    </Text>
                  ))}
                </View>
              ))}
            </ScrollView>
            <Pressable accessibilityRole="button" style={styles.closeButton} onPress={onClose}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center' },
    sheet: { backgroundColor: colors.surface, borderRadius: 14, padding: 16, maxHeight: '100%', flexShrink: 1 },
    title: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 8 },
    scroll: { flexShrink: 1 },
    scrollContent: { paddingBottom: 8 },
    legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 12 },
    legendItem: { alignItems: 'center' },
    legendPieces: { flexDirection: 'row', gap: 4 },
    legendCell: { width: LEGEND_PIECE_SIZE, height: LEGEND_PIECE_SIZE, alignItems: 'center', justifyContent: 'center', backgroundColor: '#b58863', borderRadius: 6 },
    legendLabel: { fontSize: 13, color: colors.text, marginTop: 4 },
    section: { marginBottom: 10 },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 4 },
    line: { fontSize: 14, color: colors.text, marginBottom: 4 },
    closeButton: { alignSelf: 'flex-end', paddingVertical: 10, paddingHorizontal: 18, borderRadius: 8, backgroundColor: colors.buttonBackground, marginTop: 8 },
    closeText: { color: '#fff', fontWeight: '700' },
  });
}
