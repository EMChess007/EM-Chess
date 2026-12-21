import { useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChessBoard from '../components/ChessBoard';
import GameControlBar from '../components/GameControlBar';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import ScreenHeader from '../components/ScreenHeader';
import { Text } from '../components/AppText';
import CapturedPieces from '../components/CapturedPieces';
import { CAPABLANCA_GEOMETRY, capablancaResultOfFens, capablancaResultText, capablancaVariantName } from '../logic/capablancaGame';
import { capablancaLandscapeLayout, isLandscapeWindow } from '../logic/capablancaLandscapeLayout';
import { capablancaFenTurn, capablancaMaterialRows } from '../logic/capablancaMaterial';
import type { CapablancaReplay } from '../logic/capablancaPgn';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import CapablancaLandscapeView from './CapablancaLandscapeView';
import type { PieceColor } from '../types/chess';

interface CapablancaReplayScreenProps {
  replay: CapablancaReplay;
  /** A line under the title (e.g. "vs alice · Blitz 5 min"); absent for a pasted PGN. */
  subtitle?: string;
  onExit: () => void;
}

const RESULT_WORDS: Record<string, string> = { '1-0': 'White won', '0-1': 'Black won', '1/2-1/2': 'Draw' };

/** The status line at ply `ply` (0 = the start): the move counter, and at the end the engine's verdict, or else the PGN's result (a resignation, the flag, an agreed draw). */
export function capablancaReplayStatus(replay: CapablancaReplay, ply: number): string {
  const total = replay.moves.length;
  if (ply < total) return ply === 0 ? `Start position · ${total} moves` : `Move ${ply} of ${total}`;
  const engineText = capablancaResultText(capablancaResultOfFens(replay.fens));
  if (engineText !== null) return engineText;
  const words = replay.result !== null ? RESULT_WORDS[replay.result] : undefined;
  return words !== undefined ? `${words} · Move ${total} of ${total}` : `Move ${total} of ${total}`;
}

/**
 * Capablanca C6c (command #84): a finished Capablanca / Capablanca Random game replayed move by move - from the history list (Local, Bot and Online games) or
 * from an imported PGN. The board is the shared ChessBoard on the 10 x 8 geometry, in LANDSCAPE like the game screens (useLandscapeLock: portrait again on
 * exit), from the game's own start FEN (a CRC game's setup). The position shown is the replay's FEN at that ply (the engine's, logic/capablancaPgn.ts): nothing
 * here decides a rule. No analysis is offered (Stockfish plays 8 x 8 only; roadmap "analysis for all variants").
 */
export default function CapablancaReplayScreen({ replay, subtitle, onExit }: CapablancaReplayScreenProps) {
  useLandscapeLock();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useAppColors();
  const styles = createStyles(colors);
  const total = replay.moves.length;
  const [ply, setPly] = useState(total); // 0 = the start position; total = after the last move
  const [flipped, setFlipped] = useState(false);

  const fen = replay.fens[ply];
  const lastMove = ply > 0 ? replay.moves[ply - 1] : null;
  const statusText = capablancaReplayStatus(replay, ply);
  const sans = useMemo(() => replay.moves.map((m) => m.san), [replay.moves]);
  const material = useMemo(() => capablancaMaterialRows(replay.moves.slice(0, ply), capablancaFenTurn(replay.fens[0])), [replay, ply]);
  const topColor: PieceColor = flipped ? 'w' : 'b';
  const bottomColor: PieceColor = flipped ? 'b' : 'w';
  const captured = (color: PieceColor, singleLine = false) => (
    <CapturedPieces pieces={material[color].captured} color={material[color].iconColor} advantage={material[color].advantage} singleLine={singleLine} />
  );
  const selectMove = (index: number) => setPly(index + 1);
  const nav = [
    { key: 'first', label: '|‹', onPress: () => setPly(0), disabled: ply === 0, testID: 'capablanca-replay-first' },
    { key: 'prev', label: '‹', onPress: () => setPly((p) => Math.max(0, p - 1)), disabled: ply === 0, testID: 'capablanca-replay-prev' },
    { key: 'next', label: '›', onPress: () => setPly((p) => Math.min(total, p + 1)), disabled: ply === total, testID: 'capablanca-replay-next' },
    { key: 'last', label: '›|', onPress: () => setPly(total), disabled: ply === total, testID: 'capablanca-replay-last' },
    { key: 'flip', label: 'Flip', onPress: () => setFlipped((v) => !v), testID: 'capablanca-replay-flip' },
  ];
  const title = `${capablancaVariantName(replay.variant)} · Replay`;
  const sideLabel = (color: PieceColor) => <Text style={styles.side}>{color === 'w' ? 'White' : 'Black'}</Text>;
  const board = (squareSizeOverride?: number) => (
    <ChessBoard
      fen={fen}
      onMove={() => undefined}
      disabled
      orientation={flipped ? 'b' : 'w'}
      lastMove={lastMove}
      capablanca={replay.variant}
      geometry={CAPABLANCA_GEOMETRY}
      squareSizeOverride={squareSizeOverride}
    />
  );

  if (isLandscapeWindow(window.width, window.height)) {
    const layout = capablancaLandscapeLayout(window, insets, CAPABLANCA_GEOMETRY.files, CAPABLANCA_GEOMETRY.ranks);
    return (
      <CapablancaLandscapeView
        layout={layout}
        insets={insets}
        title={subtitle ? `${title} · ${subtitle}` : title}
        onExit={onExit}
        clocks={[sideLabel(topColor), sideLabel(bottomColor)]}
        captured={[captured(topColor, true), captured(bottomColor, true)]}
        statusText={statusText}
        statusOver={ply === total}
        reviewing={false}
        moves={sans}
        selectedIndex={ply - 1}
        autoScroll={false}
        onSelectMove={selectMove}
        buttons={nav}
        board={board(layout.squareSize)}
      />
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader title={title} subtitle={subtitle} onBack={onExit} backLabel="‹ Back" />
      <MoveListStrip moves={sans.map((san) => ({ san }))} selectedIndex={ply - 1} autoScroll={false} onSelectMove={selectMove} />
      <GameScreenBody bottomBar={<GameControlBar items={nav} />}>
        <Text style={styles.status} testID="capablanca-replay-status">
          {statusText}
        </Text>
        <View style={styles.playerRow}>
          {sideLabel(topColor)}
          {captured(topColor)}
        </View>
        {board()}
        <View style={styles.playerRow}>
          {sideLabel(bottomColor)}
          {captured(bottomColor)}
        </View>
      </GameScreenBody>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    status: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center', marginBottom: 6 },
    playerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', paddingHorizontal: 8, marginVertical: 4 },
    side: { fontSize: 15, fontWeight: '600', color: colors.text, paddingVertical: 4, paddingHorizontal: 10 },
  });
}
