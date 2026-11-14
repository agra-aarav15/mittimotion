/**
 * Typed export failures.
 *
 * The exporter must never silently substitute a format the caller did not ask for.
 * When the mediabunny + WebCodecs pipeline cannot produce the requested
 * container/codec combination these errors say exactly what failed, so the UI can
 * show an honest message instead of a corrupt or mislabelled file.
 */
import type { ExportContainer } from '../media/types';

/** What part of the requested output the pipeline cannot produce. */
export type ExportUnsupportedKind = 'container' | 'video-codec' | 'audio-codec';

/** Machine-readable context attached to an {@link ExportUnsupportedError}. */
export interface ExportUnsupportedDetails {
  container: ExportContainer | string;
  videoCodec?: string | null;
  audioCodec?: string | null;
  width?: number;
  height?: number;
  fps?: number;
}

/**
 * The runtime cannot encode/mux the requested container or codec.
 * Callers should surface {@link ExportUnsupportedError.message} to the user and
 * offer a different preset; retrying the same preset cannot succeed.
 */
export class ExportUnsupportedError extends Error {
  /** Stable discriminator for error handlers (independent of the message). */
  readonly code = 'unsupported-export-format';
  readonly kind: ExportUnsupportedKind;
  readonly details: ExportUnsupportedDetails;

  constructor(kind: ExportUnsupportedKind, message: string, details: ExportUnsupportedDetails) {
    super(message);
    this.name = 'ExportUnsupportedError';
    this.kind = kind;
    this.details = details;
  }
}

/** Reasons an export request is malformed before any encoder is involved. */
export type ExportConfigurationIssue =
  | 'invalid-preset'
  | 'empty-timeline'
  | 'no-audio'
  | 'audio-unavailable';

/** The request itself is invalid (bad preset/timeline), not a platform codec gap. */
export class ExportConfigurationError extends Error {
  /** Stable discriminator for error handlers. */
  readonly code = 'export-configuration';
  readonly issue: ExportConfigurationIssue;

  constructor(issue: ExportConfigurationIssue, message: string) {
    super(message);
    this.name = 'ExportConfigurationError';
    this.issue = issue;
  }
}