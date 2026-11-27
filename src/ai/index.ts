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

// caption placement for vertical platforms (pure geometry, no AI runtime)
export {
  CAPTION_GAP_PX,
  CAPTION_HYSTERESIS_PX,
  CAPTION_PLACEMENT_LADDER,
  CAPTION_SIDE_PADDING_PX,
  DEFAULT_CAPTION_HEIGHT_PX,
  MOUTH_FALLBACK_GAP_PX,
  MOUTH_RATIO,
  PLATFORM_CHROME,
  SUBJECTLESS_ANCHOR_RATIO,
  captionSafeArea,
  chooseCaptionPlacement,
  rectsOverlap,
} from './captions';
export type {
  CaptionBand,
  CaptionBandId,
  CaptionPlacement,
  CaptionPlacementInput,
  PlatformChrome,
  PlatformId,
} from './captions';

// analysis (audio / shots / speech-to-text)
export * from './analysis';

// first-party skill library: markdown instruction packs compiled into the bundle
export {
  SKILLS,
  buildSkillIndex,
  getSkill,
  hasSkill,
  hasSkillReference,
  listSkillReferences,
  listSkills,
  normalizeSkillName,
  skillLibraryLines,
} from './skills';
export {
  DEFAULT_SKILL_TOKEN_BUDGET,
  MAX_SELECTED_SKILLS,
  extractMentions,
  normalizePhrase,
  renderSkillBlock,
  renderSkillForPrompt,
  selectSkills,
} from './skills/selector';
export { SKILL_MAX_BYTES, SkillLoadError } from './skills/types';
export type { SkillIndexBuild } from './skills';
export type { SkillSelection, SkillSelectionEntry, SkillSelectionRequest } from './skills/selector';
export type { SkillRecord } from './skills/types';

// motion-phrase bridge
export * from './motionPrompt';

// provider adapters
export * from './providers';

// typed services + React hooks for screens
export * from './react';

// master auto-editor (Filmora-grade styles + dual-engine)
export * from './masterEdit';
