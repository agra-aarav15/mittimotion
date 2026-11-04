/**
 * App version shown in the UI / platform info.
 *
 * Single source of truth: package.json (Lead-owned, read-only import). The Electron shell
 * overrides this with `app.getVersion()` from the packaged binary.
 */
import packageJson from '../../package.json';

export const APP_VERSION: string = typeof packageJson.version === 'string' ? packageJson.version : '0.2.0';
