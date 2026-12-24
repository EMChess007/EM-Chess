import { chaturajiRulesSheet } from '../logic/chaturajiUi';
import RulesSheet from './RulesSheet';

interface ChaturajiRulesSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * The Chaturaji rules, as a sheet that opens over whatever screen asked for it - the setup screen and the game's control bar (CHATURAJI_SPEC.md section 9). The text is
 * `chaturajiRulesSheet()`: every number in it comes from the engine's own constants, so it cannot say something the game does not do.
 */
export default function ChaturajiRulesSheet({ visible, onClose }: ChaturajiRulesSheetProps) {
  return <RulesSheet visible={visible} onClose={onClose} game="Chaturaji" sections={chaturajiRulesSheet()} />;
}
