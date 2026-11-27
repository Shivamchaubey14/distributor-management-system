import { Image } from 'react-native';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const LOGO = require('../../assets/brand/logo.png');

/** The Shwetdhara logo from the web app (mark, name and tagline). */
export function BrandHeader({ width = 220 }: { width?: number }) {
  return (
    <Image
      source={LOGO}
      accessibilityRole="image"
      accessibilityLabel="Shwetdhara"
      style={{ width, height: (width * 252) / 867, alignSelf: 'flex-start' }}
      resizeMode="contain"
    />
  );
}
