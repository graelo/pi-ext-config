# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-29

### Added

- JSONC support through `jsonc-parser`: both `.jsonc` and `.json` files accept
    `//` and `/* */` comments and trailing commas. Malformed input reports the
    parser error code and text offset, then falls through to the next candidate.
- Four config naming variants per tier, in priority order:
    `<extension-id>/config.jsonc`, `<extension-id>/config.json`,
    `<extension-id>.jsonc`, and `<extension-id>.json`. Project candidates
    precede global candidates, for up to eight paths altogether.
- Exported `CONFIG_DIR_NAME`, `CONFIG_FILENAME_JSONC`, and
    `CONFIG_FILENAME_JSON` constants for consumers that construct config paths.

### Changed

- **Breaking:** config now lives in `extension-config/`, not `extensions/`:
    project config is under `<repo-root>/.pi/extension-config/` and global
    config is under `<agent-dir>/extension-config/`. Old locations are not read;
    there is no backward-compatible fallback.
- **Breaking:** the exported `CONFIG_FILENAME` constant is removed in favour of
    `CONFIG_FILENAME_JSONC` and `CONFIG_FILENAME_JSON`.
- Merge strategies now layer every readable candidate, including multiple
    naming variants within one tier. `first-match` still stops at the first
    readable file.
- Updated `@earendil-works/pi-coding-agent` to `^1.12.0`, `vitest` to
    `^4.1.12`, and `@types/node` to `^22.20.8`; refreshed transitive
    dependencies and resolved all 12 reported vulnerabilities.

### Migration

Move each existing file manually. For a nested global config:

```sh
mkdir -p ~/.pi/agent/extension-config/pi-model-discovery
mv ~/.pi/agent/extensions/pi-model-discovery/config.json \
  ~/.pi/agent/extension-config/pi-model-discovery/config.json
```

For a project config, move
`<repo-root>/.pi/extensions/<extension-id>/config.json` to
`<repo-root>/.pi/extension-config/<extension-id>/config.json`.

Either tier also accepts a flat file instead:
`<config-tier>/extension-config/<extension-id>.json` (or `.jsonc`). Rename to
`.jsonc` when adding comments or trailing commas, although both extensions
accept JSONC syntax.

## [0.2.0] - 2026-08-06

### Added

- `ConfigLocationOptions.includeProject` optionally disables the project tier.
  It defaults to `true` for backward compatibility; when `false`, config lookup
  uses only the global tier.

### Changed

- Relaxed `@types/node` dependency from `^22.15.3` to `^22` to avoid pinning
  an arbitrary minimum patch version.

## [0.1.0] - 2026-07-28

First release. Nothing was published before this, so everything below is new.

### Added

- `loadConfig()` reads `config.json` from the project tier
    (`<repo-root>/.pi/extensions/<extension-id>/`) and the global tier
    (`<agent-dir>/extensions/<extension-id>/`), applied over caller-supplied
    defaults. It returns the resulting config alongside the contributing
    `sources`, every `candidate` path, and any `diagnostics`.
- Three strategies for combining the two tiers, chosen per extension:
    `"first-match"` (the default) reads only the highest-priority file;
    `"shallow-merge"` layers files by top-level key; `"deep-merge"` layers them
    recursively. Arrays are replaced wholesale under both merge strategies.
- `getConfigPaths()` returns the candidate paths in priority order whether or
    not they exist, so an extension can tell the user where a config file could
    go. The project tier is omitted entirely outside a git repository.
- `resolveConfigPath()` returns the highest-priority file that exists.
- `findGitRoot()` walks up to the enclosing repository root, treating `.git` as
    a marker whether it is a directory or a file, so worktrees and submodules
    resolve correctly.
- The config returned by `loadConfig()` shares no state with the caller's
    defaults, at any depth, so mutating it cannot leak into a module-level
    constant.
- Diagnostics distinguish a file that could not be read from one holding
    invalid JSON or a non-object, and an unusable file falls through to the next
    location rather than stranding the extension. Nothing is ever written to the
    console: reporting is the extension's call.

[Unreleased]: https://github.com/graelo/pi-ext-config/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/graelo/pi-ext-config/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/graelo/pi-ext-config/releases/tag/v0.2.0
[0.1.0]: https://github.com/graelo/pi-ext-config/releases/tag/v0.1.0
