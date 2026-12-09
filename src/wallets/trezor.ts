import TrezorConnect from '@trezor/connect-web';
import { Transaction } from '@stellar/stellar-sdk';

import { IWallet } from '../types';
import { getState } from '../store';
import { SupportedWallet } from '../enums';
import { waitForTrezor } from '../utils/initializeTrezor';

const TREZOR_PATH = "m/44'/148'/0'";

// Connect 9 returned `{ payload: { error } }`. Connect 10 returns `{ error: { message } }`.
// Read both so a failure still names the same cause either way.
const trezorFailure = (result: {
  error?: { message?: string };
  payload?: { error?: string };
}): string =>
  result.error?.message || result.payload?.error || 'Unknown Trezor error';

const getTrezorAddress = async (): Promise<string> => {
  const result = await TrezorConnect.stellarGetAddress({
    path: TREZOR_PATH,
    showOnTrezor: false,
  });

  if (!result.success) {
    throw new Error(`BLUX: ${trezorFailure(result)}`);
  }

  return result.payload.address;
};

export const trezorConfig: IWallet = {
  name: SupportedWallet.Trezor,
  website: 'https://trezor.io',

  connect: async () => {
    try {
      await waitForTrezor();

      const address = await getTrezorAddress();

      return address;
    } catch {
      throw new Error('BLUX: Failed to connect to Trezor.');
    }
  },
  disconnect: async () => { },

  getNetwork: async () => {
    throw new Error('BLUX: Trezor does not support the getNetwork function');
  },

  isAvailable: async () => {
    const { config } = getState();

    return typeof window !== 'undefined' && !!config.trezor;
  },

  signAuthEntry: async () => {
    throw new Error('BLUX: Trezor does not support the signAuthEntry function');
  },

  signMessage: async () => {
    throw new Error('BLUX: Trezor does not support the signMessage function');
  },

  signTransaction: async (xdrStr: string, options): Promise<string> => {
    try {
      await waitForTrezor();

      const account = await getTrezorAddress();

      const tx = new Transaction(xdrStr, options.network);

      const result = await TrezorConnect.stellarSignTransaction({
        // Keep sending the Stellar SDK Transaction instance. Trezor's object type
        // rejects SDK MemoType ("text" and friends), and xdrBase64 is a different
        // call that has not been verified against the Suite popup this build talks to.
        transaction: tx as never,
        path: TREZOR_PATH,
        networkPassphrase: options.network,
      });

      if (!result.success) {
        throw new Error(`BLUX: ${trezorFailure(result)}`);
      }

      tx.addSignature(
        account,
        Buffer.from(result.payload.signature, 'hex').toString('base64'),
      );

      return tx.toXDR();
    } catch {
      throw new Error('BLUX: Failed to sign the transaction with Trezor.');
    }
  },
};
