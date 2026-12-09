import { SupportedWallet } from '../enums';

const freighterAliases = new Set([
  'freighter',
  'varial',
  'freightervarial',
  'varialfreighter',
  'varialformerlyfreighter',
]);

/** Normalize wallet aliases for configuration, lookup, and stored sessions. */
export const canonicalWalletName = (name: string): string => {
  const normalized = name.toLowerCase().replace(/[\s()/_-]+/g, '');
  return freighterAliases.has(normalized) ? 'freighter' : normalized;
};

/** Resolve an alias to the registry/UI name; unknown names stay unresolved. */
export const resolveWalletName = (name: string): SupportedWallet | undefined => {
  const canonical = canonicalWalletName(name);
  return Object.values(SupportedWallet).find(
    (wallet) => canonicalWalletName(wallet) === canonical,
  );
};
