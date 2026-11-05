/**
 * Public surface of the AI layer for app/UI code.
 *
 * Everything here is typed and provider-agnostic. Screens should import from
 * '@/ai' (or '@/ai/react' for hooks) and never touch secrets directly.
 */
export * from './types';

// errors + platform seam
export {
  AiError,
  PlanFailedError,
  isAiError,
  isAbortLike,
  toAiError,
  classifyHttpStatus,
  httpStatusError,
  extractProviderMessage,
  redactSecrets,
  truncate,
  throwIfAborted,
} from './errors';
export type { AiErrorKind, AiErrorOptions } from './errors';

export {
  setAiPlatform,
  getAiPlatform,
  getAiPlatformSource,
  hasAiPlatformBridge,
  describeKeyStorage,
  readPreference,
  writePreference,
  isPlatformBridgeLike,
  KEY_STORAGE_DEV_WARNING,
} from './platform';
export type {
  AiPlatform,
  AiPlatformSource,
  AiPlatformFormPart,
  AiPlatformFormRequest,
  AiPlatformStreamEvent,
  AiPlatformStreamResponse,
} from './platform';

// transport (exported for advanced integrations / tests)
export {
  httpRequest,
  openSse,
  httpMultipart,
  createSseParser,
  parseSseText,
  parseSseDataJson,
  linkTimeout,
} from './http';
export type { AiHttpRequest, AiHttpResponse, AiStreamResponse, RawSseEvent, AiMultipartPart, AiMultipartRequest } from './http';

// catalog + routing
export * from './catalog';

// keys, store, secret refs
export * from './keys';
export * from './store';
export { keyRefFor, API_KEY_REF_PREFIX, isKeyRef, PROVIDER_STORE_PREFERENCE_KEY } from './secretRefs';

// prompts, validation, planner
export * from './prompt';
export * from './planValidate';
export * from './planner';

// agent runtime + moments
export * from './agent';
export * from './moments';

// analysis (audio / shots / speech-to-text)
export * from './analysis';

// motion-phrase bridge
export * from './motionPrompt';

// provider adapters
export * from './providers';

// typed services + React hooks for screens
export * from './react';

// master auto-editor (Filmora-grade styles + dual-engine)
export * from './masterEdit';
