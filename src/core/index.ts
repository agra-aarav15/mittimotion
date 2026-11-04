/**
 * Editor core public barrel.
 *
 * UI code should import from `@/core` (this file) rather than deep paths.
 * Contracts (types, schema, renderer) are re-exported as well so screens have
 * one stable entry point. Everything here is DOM-free except the compositor
 * functions, which take a CanvasRenderingContext2D as an argument.
 */
export * from './types';
export * from './schema';
export * from './renderer';

export { DEFAULT_CAPTION_STYLE, DEFAULT_FONT_FAMILY, DEFAULT_TEXT_STYLE } from './types';

export * from './util';
export * from './project';
export * from './keyframes';
export * from './transitions';
export * from './commands';
export * from './playback';
export * from './store';
export * from './render';
