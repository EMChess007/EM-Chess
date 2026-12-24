import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';

interface RulesSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The game's name: "How to play <game>". */
  game: string;
  sections: readonly { readonly title: string; readonly lines: readonly string[] }[];
}

/** The rules of a game as titled lines of text, in a sheet over whatever screen asked for it (Chaturaji, 3 Player Chess). A sheet with pictures or languages has its own component. */
export default function RulesSheet({ visible, onClose, game, sections }: RulesSheetProps) {
  const colors = useAppColors();
  const insets = useSafeAreaInsets();
  const styles = createStyles(colors);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* A Modal is its own window: the sheet keeps clear of the system bars and the cutout by padding the backdrop with the insets. */}
      <View style={[styles.backdrop, { paddingTop: 16 + insets.top, paddingBottom: 16 + insets.bottom, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
        {/* The sheet itself is only rendered while it is open, so closing it takes the text off the page at once (the modal's own fade only dims the backdrop). */}
        {visible && (
          <View style={styles.sheet} accessibilityViewIsModal accessibilityLabel={`${game} rules`}>
            <Text style={styles.title}>How to play {game}</Text>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
              {sections.map((section) => (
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
            <Pressable accessibilityRole="button" accessibilityLabel="Close the rules" testID="rules-close" style={styles.close} onPress={onClose}>
              <Text style={styles.closeText}>Got it</Text>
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
    sheet: { maxHeight: '90%', borderRadius: 14, padding: 16, gap: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    title: { fontSize: 19, fontWeight: '800', color: colors.text },
    scroll: { flexGrow: 0 },
    scrollContent: { gap: 12, paddingBottom: 4 },
    section: { gap: 4 },
    sectionTitle: { fontSize: 14, fontWeight: '800', color: colors.gold },
    line: { fontSize: 14, lineHeight: 20, color: colors.text },
    close: { alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12, borderRadius: 10, backgroundColor: colors.buttonBackground },
    closeText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  });
}
