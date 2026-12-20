import type { GameVariant } from '../components/VariantSelector';

/**
 * The 2-player variants that exist only on the DEVICE (Local, and Bots): hidden in every online selector (VariantSelector: Online, Challenge, Tournaments) and in
 * Spectate. Capablanca C2 (command #77) put Capablanca and Capablanca Random here; C6a (command #82) shipped their online play (CapablancaOnlineGame,
 * CapablancaSpectatorView), so the list is EMPTY today. `localOnlyVariants.test.ts` pins it, and which modes offer the two Capablanca variants.
 * Add an id here only for a variant whose online play does not exist yet.
 */
export const LOCAL_ONLY_VARIANTS: readonly GameVariant[] = [];

export function isLocalOnlyVariant(variant: GameVariant): boolean {
  return LOCAL_ONLY_VARIANTS.includes(variant);
}
