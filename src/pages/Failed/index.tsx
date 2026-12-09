import { Route } from '../../enums';
import { useAppStore } from '../../store';
import Button from '../../components/Button';
import { useLang } from '../../hooks/useLang';
import { getWalletConfig, getWalletDisplayName } from '../../wallets';
import Divider from '../../components/Divider';
import CDNFiles from '../../constants/cdnFiles';
import CDNImage from '../../components/CDNImage';
import signMessageProcess from '../../stellar/processes/signMessageProcess';
import signAuthEntryProcess from '../../stellar/processes/signAuthEntryProcess';
import connectWalletProcess from '../../stellar/processes/connectWalletProcess';
import sendTransactionProcess from '../../stellar/processes/sendTransactionProcess';

const Failed = () => {
  const t = useLang();
  const store = useAppStore((store) => store);

  // Set only when a login was rejected by the project's allowlist/blocklist.
  // Retrying the same identity is pointless, so we explain why and send the
  // user back to pick a different account instead of offering "Try again".
  const isAccessDenied = store.waitingStatus === 'login' && !!store.loginError;
  const walletName = getWalletDisplayName(store.user?.authValue ?? 'wallet');

  const getFailureContent = () => {
    switch (store.waitingStatus) {
      case 'signMessage':
        return {
          title: t('messageSigningFailed', { walletName }),
          message: t('messageSigningRetryMessage'),
          action: t('signMessage'),
        };
      case 'signAuthEntry':
        return {
          title: t('authEntrySigningFailed', { walletName }),
          message: t('authEntrySigningRetryMessage'),
          action: t('signAuthEntry'),
        };
      case 'sendTransaction':
        return {
          title: t('transactionSigningFailed', { walletName }),
          message: t('transactionSigningRetryMessage'),
          action: t('signTransaction'),
        };
      case 'login':
      default:
        return {
          title: t('loginFailed'),
          message: t('loginRetryMessage'),
          action: t('tryAgain'),
        };
    }
  };

  const failureContent = getFailureContent();

  const handleRetry = () => {
    if (store.waitingStatus === 'signMessage') {
      signMessageProcess(store);
    } else if (store.waitingStatus === 'signAuthEntry') {
      signAuthEntryProcess(store);
    } else if (store.waitingStatus === 'sendTransaction') {
      sendTransactionProcess(store);
    } else if (store.waitingStatus === 'login') {
      const wallet = getWalletConfig(store.user?.authValue || 'Rabet');
      if (wallet) connectWalletProcess(store, wallet);
    }
  };

  const handleBackToLogin = () => {
    store.setLoginError(undefined);
    store.setRoute(Route.ONBOARDING);
  };

  if (isAccessDenied) {
    return (
      <div className="bluxcc:mt-4 bluxcc:flex bluxcc:w-full bluxcc:flex-col bluxcc:items-center bluxcc:justify-center bluxcc:select-none">
        <div className="bluxcc:mb-6 bluxcc:flex bluxcc:items-center bluxcc:justify-center">
          <CDNImage name={CDNFiles.RedExclamation} props={{}} />
        </div>

        <div className="bluxcc:flex-col bluxcc:space-y-2 bluxcc:text-center bluxcc:font-medium">
          <p className="bluxcc:text-xl">{t('accessDeniedTitle')}</p>

          <p className="bluxcc:text-sm">{store.loginError}</p>

          <p className="bluxcc:text-sm bluxcc:opacity-70">
            {t('accessDeniedHelp')}
          </p>
        </div>

        <Divider />

        <Button onClick={handleBackToLogin} state="enabled" variant="outline">
          {t('back')}
        </Button>
      </div>
    );
  }

  return (
    <div className="bluxcc:mt-4 bluxcc:flex bluxcc:w-full bluxcc:flex-col bluxcc:items-center bluxcc:justify-center bluxcc:select-none">
      <div
        className={`bluxcc:mb-6 bluxcc:flex bluxcc:items-center bluxcc:justify-center`}
      >
        <CDNImage name={CDNFiles.RedExclamation} props={{}} />
      </div>

      <div className="bluxcc:flex-col bluxcc:space-y-2 bluxcc:text-center bluxcc:font-medium">
        <p className="bluxcc:text-xl">{failureContent.title}</p>

        <p className="bluxcc:text-sm">{failureContent.message}</p>
      </div>

      <Divider />

      <Button onClick={handleRetry} state="enabled" variant="outline">
        {failureContent.action}
      </Button>
    </div>
  );
};

export default Failed;
