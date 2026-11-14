/**
 * Type declarations for electron/path-allowlist.mjs.
 *
 * The implementation intentionally imports nothing from `electron`, so it can be
 * exercised in plain Node (unit tests / smoke checks).
 */

/** Media extensions (without leading dot, lower-case) the media protocol may stream. */
export declare const MEDIA_EXTENSIONS: string[];

/**
 * `path.resolve` normalization with Windows lower-casing.
 * @returns the normalized path, or `null` for non-string / empty / NUL-containing input.
 */
export declare function normalizePath(p: unknown): string | null;

/** True when `p` is a string whose extension is in {@link MEDIA_EXTENSIONS}. */
export declare function isMediaFilePath(p: unknown): boolean;

/** An isolated authorization registry. */
export interface PathRegistry {
  /** Exact normalized file paths authorized by a user dialog (or project media handles). */
  readonly allowedPaths: Set<string>;
  /** Normalized directories whose entire subtree is trusted (userData / autosave dir). */
  readonly allowedRoots: Set<string>;
  /** Registers an exact file path. Returns false when the path is unusable. */
  allowFilePath(p: unknown): boolean;
  /** Registers a directory root. Returns false when the path is unusable. */
  allowRoot(p: unknown): boolean;
  /**
   * True when the target is an absolute local path that is an explicitly authorized
   * file, a trusted root, or inside a trusted root. UNC shares require an explicit
   * registration via {@link PathRegistry.allowFilePath}.
   */
  isPathAllowed(target: unknown): boolean;
  /** Removes a previously authorized path or root. Returns true when something was removed. */
  forgetPath(p: unknown): boolean;
}

/** Creates an independent authorization registry. */
export declare function createPathRegistry(): PathRegistry;

/** Convenience helpers bound to a module-level default registry. */
export declare const allowFilePath: (p: unknown) => boolean;
export declare const allowRoot: (p: unknown) => boolean;
export declare const isPathAllowed: (target: unknown) => boolean;
export declare const forgetPath: (p: unknown) => boolean;

/** Result of {@link authorizeProjectMedia}. */
export interface AuthorizedProjectMedia {
  /** Existing, media-extension file paths referenced by the project JSON. */
  paths: string[];
  /** Resolved parent directory of `projectPath`, when a non-empty one was supplied. */
  projectDir?: string;
}

/**
 * Best-effort extraction of a saved project's media paths.
 *
 * @param jsonText parsed JSON text (invalid JSON yields `{ paths: [] }`)
 * @param isFile synchronous predicate returning true only for existing regular files
 * @param isMediaFile optional synchronous media-extension predicate (defaults to
 *   {@link isMediaFilePath})
 * @param projectPath optional project file path; when a non-empty string, `projectDir`
 *   (its resolved parent directory) is included in the result
 */
export declare function authorizeProjectMedia(
  jsonText: unknown,
  isFile: (p: string) => boolean,
  isMediaFile?: (p: string) => boolean,
  projectPath?: string,
): AuthorizedProjectMedia;
