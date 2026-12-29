/**
 * Shared config-file resolution for pi extensions.
 *
 * Every extension looks in the same two config tiers, in this order:
 *
 *  1. Project: `<repo-root>/.pi/extension-config/`
 *  2. Global:  `<agent-dir>/extension-config/`
 *
 * Each tier supports nested `<extension-id>/config.jsonc` and `config.json` files,
 * plus flat `<extension-id>.jsonc` and `<extension-id>.json` files. JSONC comments
 * and trailing commas are accepted. What happens when several files exist is the
 * extension author's call, via `strategy`: `"first-match"` reads only the
 * highest-priority readable file, while `"shallow-merge"` and `"deep-merge"` layer
 * every readable file over lower-priority ones. Defaults always sit underneath
 * whatever is read.
 */

import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  getNodeValue,
  parseTree,
  printParseErrorCode,
  type ParseError,
} from "jsonc-parser";

/** Directory holding per-extension config inside a repository. */
const PROJECT_CONFIG_DIR = ".pi";

/** Directory holding per-extension config in each config tier. */
export const CONFIG_DIR_NAME = "extension-config";

export const CONFIG_FILENAME_JSONC = "config.jsonc";
export const CONFIG_FILENAME_JSON = "config.json";

/**
 * Find the root of the git repository containing `startPath`.
 *
 * `.git` is a directory in a normal clone but a *file* in worktrees and submodules,
 * so mere existence is what marks the root — never check `isDirectory()` here.
 *
 * @returns the repository root, or `null` when `startPath` is not inside a repository.
 */
export function findGitRoot(startPath: string): string | null {
  let current = resolve(startPath);
  const root = resolve("/");

  while (current !== root) {
    if (existsSync(join(current, ".git"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export interface ConfigLocationOptions {
  /** Where to start looking for the repository root. Defaults to `process.cwd()`. */
  cwd?: string;
  /**
   * Overrides the agent directory. Defaults to pi's own `getAgentDir()`, which already
   * honours `PI_CODING_AGENT_DIR` and expands a leading `~`. Intended for tests.
   */
  agentDir?: string;
  /** Whether to consider the project config tier. Defaults to `true`. */
  includeProject?: boolean;
}

/**
 * Candidate config paths in priority order, whether or not they exist.
 *
 * Each tier contributes four paths, in priority order: nested JSONC, nested JSON,
 * flat JSONC, then flat JSON. The project tier is omitted entirely when `cwd` is not
 * inside a git repository — a bare `./.pi/extension-config/...` relative to wherever
 * the agent happens to have been started is not something anyone means to configure.
 */
export function getConfigPaths(
  extensionId: string,
  options: ConfigLocationOptions = {},
): string[] {
  const paths: string[] = [];

  if (options.includeProject !== false) {
    const gitRoot = findGitRoot(options.cwd ?? process.cwd());
    if (gitRoot) {
      paths.push(...getTierConfigPaths(resolve(gitRoot, PROJECT_CONFIG_DIR), extensionId));
    }
  }

  const agentDir = options.agentDir ?? getAgentDir();
  paths.push(...getTierConfigPaths(agentDir, extensionId));

  return paths;
}

/** Candidate paths within one project or global tier, highest priority first. */
function getTierConfigPaths(baseDir: string, extensionId: string): string[] {
  const configDir = resolve(baseDir, CONFIG_DIR_NAME);
  return [
    resolve(configDir, extensionId, CONFIG_FILENAME_JSONC),
    resolve(configDir, extensionId, CONFIG_FILENAME_JSON),
    resolve(configDir, `${extensionId}.jsonc`),
    resolve(configDir, `${extensionId}.json`),
  ];
}

/**
 * The highest-priority candidate that exists, or `null` when none do.
 *
 * This only checks for existence; a file that exists but holds malformed JSON/JSONC is
 * still returned. Use {@link loadConfig} to actually read and validate one.
 */
export function resolveConfigPath(
  extensionId: string,
  options: ConfigLocationOptions = {},
): string | null {
  return getConfigPaths(extensionId, options).find((path) => existsSync(path)) ?? null;
}

/**
 * How to combine config files when more than one exists.
 *
 * - `"first-match"` (the default) reads only the highest-priority readable file. It
 *   replaces every lower-priority file, so it has to be complete. Which file is in
 *   effect is always obvious.
 * - `"shallow-merge"` layers every readable file over lower-priority ones by
 *   top-level key, so a higher-priority config can override one setting and inherit
 *   the rest. A nested object replaces its lower-priority counterpart wholesale
 *   rather than being merged into it — which is what you want when its keys travel
 *   together.
 * - `"deep-merge"` layers files recursively, so nested objects are merged key by
 *   key at every level. Arrays are still replaced wholesale — they are rarely
 *   intended to be concatenated.
 */
export type ConfigStrategy = "first-match" | "shallow-merge" | "deep-merge";

export interface LoadConfigOptions extends ConfigLocationOptions {
  /** Defaults to `"first-match"`. */
  strategy?: ConfigStrategy;
}

export interface LoadedConfig<T> {
  /** Defaults with every contributing file applied over them. */
  config: T;
  /**
   * The files that contributed, lowest priority first, so the last entry is the one
   * that had the final say. Empty when nothing readable was found.
   */
  sources: string[];
  /** Every candidate path in priority order, whether or not it existed. */
  candidates: string[];
  /**
   * Problems worth surfacing to the user: files that existed but could not be used.
   * Reporting is left to the caller — a library has no business writing to the console.
   */
  diagnostics: string[];
}

/**
 * Read config from disk, applied over `defaults`.
 *
 * A file that exists but holds malformed JSON/JSONC (or a non-object) is reported in
 * `diagnostics` and skipped, falling through to the next candidate: a stray project
 * config should not strand an extension with no configuration at all.
 *
 * The returned config shares nothing with `defaults`, so mutating it is safe even
 * when `defaults` is the module-level constant it usually is. That costs a
 * `structuredClone`, so `defaults` must be structured-cloneable: JSON-shaped values
 * plus `Date`, `Map`, `Set` and friends. A function in there throws, and a class
 * instance comes back as a plain object with its prototype gone — neither belongs in
 * something that mirrors a `config.jsonc` or `config.json`.
 */
export function loadConfig<T extends object>(
  extensionId: string,
  defaults: T,
  options: LoadConfigOptions = {},
): LoadedConfig<T> {
  const strategy = options.strategy ?? "first-match";
  const candidates = getConfigPaths(extensionId, options);
  const diagnostics: string[] = [];
  const found: Array<{ path: string; values: Partial<T> }> = [];

  for (const path of candidates) {
    const values = readConfigFile<T>(path, diagnostics);
    if (!values) continue;

    found.push({ path, values });
    if (strategy === "first-match") break;
  }

  // `candidates` runs highest priority first, so apply it back to front and let the
  // higher-priority file win. Under "first-match" there is at most one entry anyway.
  const contributing = found.reverse();

  const apply = strategy === "deep-merge" ? deepMerge : shallowMerge;

  // Cloned, not spread: a nested default no file overrides would otherwise be handed
  // back by reference, and one caller mutating it would poison every later call.
  let config = structuredClone(defaults);
  for (const { values } of contributing) {
    config = apply(config, values);
  }

  return {
    config,
    sources: contributing.map(({ path }) => path),
    candidates,
    diagnostics,
  };
}

/** Layer `overlay` over `base` by top-level key, leaving both untouched. */
function shallowMerge<T extends object>(base: T, overlay: Partial<T>): T {
  return { ...base, ...overlay };
}

/**
 * Recursively merge `overlay` into `base`. Plain objects are merged key by key at
 * every level; everything else (arrays, primitives, `null`) is replaced.
 *
 * Never mutates either argument — always returns a new object. The cast is the price
 * of spreading a generic into an index signature; it is contained to this function.
 */
function deepMerge<T extends object>(base: T, overlay: Partial<T>): T {
  const result = { ...base } as Record<string, unknown>;

  for (const [key, overlayVal] of Object.entries(overlay)) {
    const baseVal = Object.hasOwn(result, key) ? result[key] : undefined;
    const value =
      isPlainObject(baseVal) && isPlainObject(overlayVal)
        ? deepMerge(baseVal, overlayVal)
        : overlayVal;
    setOwnProperty(result, key, value);
  }

  return result as T;
}

/**
 * Whether `value` is a bare object literal, as opposed to an array or a class
 * instance. Only these are merged key by key: a `Date` or a `Map` in `defaults` is
 * a value, not a namespace, and must be replaced wholesale.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Parse one config file. Returns `null` when it is absent or unusable, appending a
 * note to `diagnostics` in the latter case.
 *
 * Reading and parsing are deliberately separate: a file pi cannot open is a different
 * problem from one holding bad JSON/JSONC, and the diagnostic is all the caller has to
 * go on. Blaming the JSON for an `EACCES` sends the user off editing a healthy file.
 * Both file extensions use the JSONC parser, which accepts comments and trailing commas.
 */
function readConfigFile<T extends object>(
  path: string,
  diagnostics: string[],
): Partial<T> | null {
  if (!existsSync(path)) return null;

  let contents: string;
  try {
    contents = readFileSync(path, "utf-8");
  } catch (err) {
    // Vanished since the check above — that is an absent config, not a broken one.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    const reason = err instanceof Error ? err.message : String(err);
    diagnostics.push(`${path} could not be read (${reason}); ignoring it.`);
    return null;
  }

  const errors: ParseError[] = [];
  const tree = parseTree(contents, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const { error, offset } = errors[0];
    const reason = `${printParseErrorCode(error)} at offset ${offset}`;
    diagnostics.push(`${path} is not valid JSONC (${reason}); ignoring it.`);
    return null;
  }

  // parse() assigns through Object.prototype.__proto__ and silently loses that own
  // key. getNodeValue() uses null-prototype objects instead; normalize them back to
  // ordinary objects without invoking setters so valid JSON keeps its exact keys.
  const parsed: unknown = tree ? normalizeJsonValue(getNodeValue(tree)) : undefined;

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    diagnostics.push(`${path} must hold a JSON object; ignoring it.`);
    return null;
  }

  return parsed as Partial<T>;
}

/** Normalize parser objects while preserving keys such as `__proto__` as own properties. */
function normalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeJsonValue);
  if (value === null || typeof value !== "object") return value;

  const normalized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    setOwnProperty(normalized, key, normalizeJsonValue(child));
  }
  return normalized;
}

/** Define an own property without triggering Object.prototype.__proto__. */
function setOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}
