import { FlatList, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import ScreenHeader from '../components/ScreenHeader';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { THIRD_PARTY_ASSETS } from '../data/thirdPartyAssets';
import npmLicenses from '../data/npmLicenses.json';

interface OpenSourceLicensesScreenProps {
  onBack: () => void;
}

interface NpmLicense {
  name: string;
  version: string;
  license: string;
  note?: string;
}

const PACKAGES = npmLicenses as NpmLicense[];
const keyOf = (p: NpmLicense) => `${p.name}@${p.version}`;

/**
 * More -> About -> Open-source licenses (command #71, CHECKLIST.md K13). The app is GPL-3.0-or-later because it bundles Stockfish; this screen shows the same data as
 * THIRD_PARTY_NOTICES.md: the engines, art, fonts, sounds and data (src/data/thirdPartyAssets.ts) and the production npm packages (src/data/npmLicenses.json, written by
 * `npm run notices`). One FlatList (the npm list has hundreds of rows), the components as its header, so the whole page scrolls as ONE page (CHECKLIST.md section 23).
 * No new dependency, no network.
 */
export default function OpenSourceLicensesScreen({ onBack }: OpenSourceLicensesScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);

  const header = (
    <View style={styles.headerBlock}>
      <Text style={styles.intro}>
        EM-Chess is free software: GNU General Public License, version 3 or later. Copyright (c) 2026 Emmanouil Kyriakis. It includes the components below,
        each under its own licence.
      </Text>
      <Text style={styles.sectionTitle}>Engines, art, fonts and data</Text>
      {THIRD_PARTY_ASSETS.map((a) => (
        <View key={a.name} style={styles.card} testID={`license-asset-${a.name}`}>
          <Text style={styles.cardTitle}>{a.name}</Text>
          <Text style={styles.license}>{a.license}</Text>
          <Text style={styles.body}>{a.author}</Text>
          <Text style={styles.body}>{a.notice}</Text>
          <Text style={styles.muted}>{a.source}</Text>
        </View>
      ))}
      <Text style={styles.sectionTitle}>npm packages ({PACKAGES.length})</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <ScreenHeader title="Open-source licenses" onBack={onBack} backLabel="‹ Back" />
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={PACKAGES}
        keyExtractor={keyOf}
        ListHeaderComponent={header}
        initialNumToRender={20}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Text style={styles.rowName}>
              {item.name} {item.version}
            </Text>
            <Text style={styles.rowLicense}>
              {item.license}
              {item.note ? ` (${item.note})` : ''}
            </Text>
          </View>
        )}
      />
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    list: { flex: 1 },
    listContent: { paddingHorizontal: 16, paddingBottom: 32 },
    headerBlock: { gap: 10, paddingBottom: 8 },
    intro: { fontSize: 14, color: colors.text },
    sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.textSecondary, textTransform: 'uppercase', marginTop: 8 },
    card: { backgroundColor: colors.surface, borderRadius: 8, padding: 12, gap: 4 },
    cardTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
    license: { fontSize: 14, fontWeight: '600', color: colors.text },
    body: { fontSize: 13, color: colors.text },
    muted: { fontSize: 12, color: colors.textMuted },
    row: { paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.textMuted },
    rowName: { fontSize: 13, color: colors.text },
    rowLicense: { fontSize: 12, color: colors.textSecondary },
  });
}
