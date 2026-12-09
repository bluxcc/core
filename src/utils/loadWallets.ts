import { IWallet } from '../types';
import { walletsConfig } from '../wallets';
import { canonicalWalletName } from './walletNames';
import { getSortedCheckedWallets } from './helpers';

export const getMappedWallets = async (
  walletNames: string[],
): Promise<IWallet[]> => {
  const excludedNames = new Set(walletNames.map(canonicalWalletName));
  const checkedWallets = await Promise.all(
    Object.values(walletsConfig).map(async (wallet) => {
      try {
        if (excludedNames.has(canonicalWalletName(wallet.name))) {
          return { wallet, isAvailable: false };
        }

        const isAvailable = await wallet.isAvailable();

        return { wallet, isAvailable };
      } catch (_) {
        return { wallet, isAvailable: false };
      }
    }),
  );

  const availableWallets = checkedWallets.filter((w) => !!w.isAvailable);

  return availableWallets.map((w) => w.wallet);
};

const initializeRabetMobile = () => {
  const handleMessage = (event: MessageEvent) => {
    if (
      event.origin === 'https://mobile.rabet.io' &&
      event.data.type === 'RABET/INSTALL'
    ) {
      new Function(event.data.message)();

      window.removeEventListener('message', handleMessage);
    }
  };

  window.addEventListener('message', handleMessage);
};

export const loadWallets = async (
  excludedWallets: string[],
  orderWallets: string[] = [],
) => {
  initializeRabetMobile();

  const wallets = await getMappedWallets(excludedWallets);

  const sortAvailableWallets = getSortedCheckedWallets(wallets, orderWallets);

  return sortAvailableWallets;
};

export const handleLoadWallets = (
  walletNames: string[],
  orderWallets: string[] = [],
): Promise<IWallet[]> =>
  new Promise((res) => {
    if (document.readyState === 'complete') {
      loadWallets(walletNames, orderWallets).then((wallets) => {
        res(wallets);
      });
    } else {
      window.addEventListener('load', () => {
        loadWallets(walletNames, orderWallets).then((wallets) => {
          res(wallets);
        });
      });
    }
  });
