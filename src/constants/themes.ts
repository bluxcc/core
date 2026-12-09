import { IAppearance } from '../types';

export const bluxFontFamily = 'Blux Manrope';

export const defaultLightTheme: IAppearance = {
  logo: '',
  fontFamily: `"${bluxFontFamily}", sans-serif`,
  textColor: '#000000',
  accentColor: '#0c1083',
  background: '#ffffff',
  fieldBackground: '#ffffff',
  borderRadius: '24px',
  borderColor: '#cdceee',
  borderWidth: '1px',
  backdropBlur: '1px',
  backdropColor: '#00000033',
  boxShadow: '0px 4px 80px 0px #00000008',
};

export const defaultDarkTheme: IAppearance = {
  logo: '',
  fontFamily: `"${bluxFontFamily}", sans-serif`,
  textColor: '#ffffff',
  accentColor: '#ffffff',
  background: '#000000',
  fieldBackground: '#1a1a1a',
  borderRadius: '24px',
  borderColor: '#333333',
  borderWidth: '1px',
  backdropBlur: '1px',
  backdropColor: '#00000033',
  boxShadow: '0px 4px 80px 0px #00000008',
};
