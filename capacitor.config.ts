import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.aarav.mittimotion',
  appName: 'MittiMotion',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#080808',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
