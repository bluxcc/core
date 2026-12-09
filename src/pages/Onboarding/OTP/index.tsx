import { useState, useEffect } from 'react';

import { Route } from '../../../enums';
import Button from '../../../components/Button';
import { useLang } from '../../../hooks/useLang';
import Divider from '../../../components/Divider';
import CDNFiles from '../../../constants/cdnFiles';
import CDNImage from '../../../components/CDNImage';
import OTPInput from '../../../components/Input/OTPInput';
import { getState, IUser, useAppStore } from '../../../store';
import { isAccessDenied } from '../../../utils/errors';
import { PhoneIcon } from '../../../assets';
import { apiSendOtp, apiVerifyOtp } from '../../../utils/api';
import continueLoginProcess from '../../../stellar/processes/continueLoginProcess';
import { hydrateUserFromJwt } from '../../../stellar/processes/hydrateUserFromJwt';

const MAX_EMAIL_LENGTH = 40;

const formatEmail = (email: string) => {
  const characters = Array.from(email);
  if (characters.length <= MAX_EMAIL_LENGTH) return email;

  const atIndex = characters.lastIndexOf('@');
  if (atIndex === -1) {
    return `${characters.slice(0, MAX_EMAIL_LENGTH - 1).join('')}…`;
  }

  const localPart = characters.slice(0, atIndex);
  const domain = characters.slice(atIndex);
  // Keep the full domain when possible, with room for a recognizable prefix.
  const localLimit = Math.max(8, MAX_EMAIL_LENGTH - domain.length - 1);
  const displayLocalPart =
    localPart.length > localLimit
      ? [...localPart.slice(0, localLimit), '…']
      : localPart;

  const domainLimit = MAX_EMAIL_LENGTH - displayLocalPart.length;
  const domainTailLength = Math.floor((domainLimit - 1) / 2);
  const displayDomain =
    domain.length > domainLimit
      ? [
          ...domain.slice(0, domainLimit - domainTailLength - 1),
          '…',
          ...domain.slice(-domainTailLength),
        ]
      : domain;

  return [...displayLocalPart, ...displayDomain].join('');
};

const OTP = () => {
  const t = useLang();
  const store = useAppStore((store) => store);

  const user = store.user;
  const appearance = store.config.appearance;

  const identifier = user?.authValue;
  const isSms = user?.authMethod === 'sms' || user?.authMethod === 'phone';
  const email = user?.authMethod === 'email' ? identifier : undefined;
  const [otp, setOtp] = useState<string[]>(Array(6).fill(''));
  const [error, setError] = useState(false);

  const handleResendCode = async () => {
    try {
      await apiSendOtp(
        store.config.appId,
        store.user?.authValue || '',
        isSms ? 'sms' : 'email',
      );
    } catch (cause) {
      if (isAccessDenied(cause)) {
        store.setLoginError(cause.message);
        store.setRoute(Route.FAILED);
      }
    }
  };

  const verifyOTPRequest = async (otpString: string): Promise<void> => {
    setError(false);

    try {
      const JWT = await apiVerifyOtp(
        store.config.appId,
        store.user as IUser,
        otpString,
      );

      if (JWT) {
        setError(false);

        await hydrateUserFromJwt(
          JWT,
          isSms ? 'sms' : 'email',
          store.user?.authValue,
        );

        setTimeout(() => {
          if (!getState().modal.isOpen) {
            return;
          }

          store.setRoute(Route.SUCCESSFUL);

          setTimeout(() => {
            if (!getState().modal.isOpen) {
              return;
            }

            continueLoginProcess();
          }, 1000);
        });
      }
    } catch (cause) {
      if (isAccessDenied(cause)) {
        store.setLoginError(cause.message);
        store.setRoute(Route.FAILED);
        return;
      }

      setError(true);

      setTimeout(() => setOtp(Array(6).fill('')), 1000);
    }
  };

  useEffect(() => {
    const otpValue = otp.join('');

    if (otpValue.length === 6) {
      verifyOTPRequest(otpValue);
    }
  }, [otp, identifier]);

  return (
    <div className="bluxcc:mt-4 bluxcc:flex bluxcc:w-full bluxcc:flex-col bluxcc:items-center bluxcc:justify-center bluxcc:select-none">
      <div
        style={{
          borderColor: appearance.borderColor,
          borderWidth: appearance.borderWidth,
        }}
        className="bluxcc:mb-6 bluxcc:flex bluxcc:h-20 bluxcc:w-20 bluxcc:items-center bluxcc:justify-center bluxcc:overflow-hidden bluxcc:rounded-full bluxcc:border-2"
      >
        {isSms ? (
          <PhoneIcon fill={appearance.textColor} />
        ) : (
          <CDNImage
            name={CDNFiles.Email}
            props={{ fill: appearance.textColor }}
          />
        )}
      </div>

      <div className="bluxcc:w-full bluxcc:space-y-1 bluxcc:text-center">
        <p className="bluxcc:text-xl bluxcc:font-medium">
          {t('enterConfirmationCodeTitle')}
        </p>
        <div className="bluxcc:flex bluxcc:min-h-10 bluxcc:flex-col bluxcc:gap-1">
          {error ? (
            <p className="bluxcc:flex bluxcc:flex-1 bluxcc:items-center bluxcc:justify-center bluxcc:text-sm bluxcc:text-alert-error">
              {t('invalidCodeError')}
            </p>
          ) : (
            <p className="bluxcc:text-sm">
              {t(
                isSms
                  ? 'enterConfirmationCodeHelpSms'
                  : 'enterConfirmationCodeHelp',
              )}
            </p>
          )}
          {email && (
            <p
              className="bluxcc:text-sm bluxcc:wrap-anywhere bluxcc:font-semibold"
              dir="ltr"
              style={{
                color: appearance.textColor,
                fontFamily: appearance.fontFamily,
              }}
            >
              <span className="bluxcc:sr-only">{email}</span>
              <span aria-hidden="true" title={email}>
                {formatEmail(email)}
              </span>
            </p>
          )}
        </div>
      </div>

      <div className="bluxcc:mt-6 bluxcc:text-center">
        <OTPInput otp={otp} setOtp={setOtp} error={error} />
      </div>

      <Divider />

      <Button
        size="medium"
        state="enabled"
        variant="text"
        onClick={handleResendCode}
        style={{
          color: appearance.accentColor,
        }}
      >
        {t('resendCode')}
      </Button>
    </div>
  );
};

export default OTP;
