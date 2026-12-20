import type { GameVariant } from '../components/VariantSelector';

/**
 * Capablanca C2 (command #77): the 2-player variants that exist only on the DEVICE for now (Local, and since C4 / command #79 Bots too) - no server until C5 / C6.
 * Hidden in every online selector (VariantSelector: Online, Challenge, Tournaments) and in Spectate (no game of them can exist on the server);
 * `localOnlyVariants.test.ts` pins it. Remove an id from here when its online play ships.
 */
export const LOCAL_ONLY_VARIANTS: readonly GameVariant[] = ['capablanca', 'capablancaRandom'];

export function isLocalOnlyVariant(variant: GameVariant): boolean {
  return LOCAL_ONLY_VARIANTS.includes(variant);
}
