# @graelo/pi-ext-config

Shared config-file resolution for pi extensions.

Every extension that uses this looks in the same two config tiers, in this
order:

1. **Project** — `<repo-root>/.pi/extension-config/`, where the repo root is
    found by walking up from the current directory to the nearest `.git`
2. **Global** — `<agent-dir>/extension-config/`

Each tier supports four candidate paths, in this priority order:

| Priority | Path within the tier | Naming style |
| --- | --- | --- |
| 1 | `<extension-id>/config.jsonc` | Nested, JSONC |
| 2 | `<extension-id>/config.json` | Nested, JSON |
| 3 | `<extension-id>.jsonc` | Flat, JSONC |
| 4 | `<extension-id>.json` | Flat, JSON |

For example, the global tier can contain:

```text
<agent-dir>/extension-config/
├── pi-model-discovery/
│   ├── config.jsonc          # priority 1: wins when present and readable
│   └── config.json           # priority 2
├── pi-model-discovery.jsonc  # priority 3
└── pi-model-discovery.json   # priority 4
```

The project tier's four candidates come before the global tier's four, for up to
eight candidates altogether. The project tier is omitted outside a git
repository or when `includeProject: false` is set.

**This is a clean break from the old location.** Files under `.pi/extensions/`
or the agent directory's `extensions/` are not read, and there is no legacy
fallback. Move existing files into `extension-config/`, using either the nested
or flat name.

Both `.jsonc` and `.json` files are parsed with JSONC semantics: `//` and
`/* */` comments and trailing commas are accepted in either. Prefer `.jsonc`
when using those features so the filename tells readers what to expect.

```jsonc
{
  // Project-specific endpoint
  "url": "http://localhost:8080",
  "timeoutMs": 30000, // Trailing commas are allowed too.
}
```

What happens when several candidates exist is yours to choose, per extension:

| `strategy` | behaviour |
| --- | --- |
| `"first-match"` (default) | Only the highest-priority **readable** file is used. It **replaces** every lower-priority file, so it has to be complete. |
| `"shallow-merge"` | Every readable candidate is layered in priority order by top-level key, so a higher-priority file can override one setting and inherit the rest. A nested object replaces its lower-priority counterpart wholesale. |
| `"deep-merge"` | As above, but **recursive**: nested objects are merged key by key at every level. |

Defaults always sit underneath whatever is read. An unreadable or malformed file
is reported in `diagnostics` and skipped, so resolution falls through to the
next candidate under every strategy.

## Install

```sh
npm install @graelo/pi-ext-config
```

`@earendil-works/pi-coding-agent` is a peer dependency — the same one your
extension already declares.

## Use

```ts
import { loadConfig } from "@graelo/pi-ext-config";

interface MyConfig {
  url: string;
  timeoutMs: number;
}

const DEFAULTS: MyConfig = { url: "http://localhost:8080", timeoutMs: 30000 };

const { config, diagnostics } = loadConfig("pi-my-extension", DEFAULTS, {
  cwd: ctx.cwd,
});

for (const problem of diagnostics) {
  if (ctx.hasUI) ctx.ui.notify(problem, "warning");
  else console.warn(problem);
}
```

To layer every readable project and global candidate instead:

```ts
const { config } = loadConfig("pi-my-extension", DEFAULTS, {
  cwd: ctx.cwd,
  strategy: "shallow-merge", // or "deep-merge" for nested config
});
```

Pass `ctx.cwd` when you have it. Without it the repo root is resolved from
`process.cwd()`, which is usually right but not always the directory the user
means. Set `includeProject: false` when an extension must use only the global
config tier.

## API

### `loadConfig<T>(extensionId, defaults, options?): LoadedConfig<T>`

Reads config from disk, applied over `defaults`.

```ts
interface LoadedConfig<T> {
  config: T;              // defaults with every contributing file applied over them
  sources: string[];      // files that contributed, lowest priority first
  candidates: string[];   // every candidate path, in priority order
  diagnostics: string[];  // files that existed but could not be used
}
```

`sources` is empty when nothing readable was found, and holds at most one entry
under `"first-match"`. Its **last** entry is the file that had the final say,
under any strategy — that's the one to name in a "loaded config from…" line.

A file that exists but holds malformed JSON/JSONC (or something that isn't a
JSON object) is reported in `diagnostics` and skipped, falling through to the
next candidate — a stray project config should not strand an extension with no
configuration at all. This holds under every strategy. Under the merge
strategies, all remaining readable candidates contribute, including multiple
variants from the same tier.

Nothing is written to the console: reporting is the extension's call, since only
it knows whether that means `console.warn` or `ctx.ui.notify`. Prefer
`ctx.ui.notify` whenever `ctx.hasUI` — pi loads extensions in-process and does
not capture their output, so a `console.*` call in TUI mode writes straight onto
the terminal the renderer is drawing on. Plain `console` is right in print
(`-p`) and JSON modes, where stdout really is the output.

A diagnostic distinguishes a file that could not be **read** from one whose
JSON/JSONC could not be **parsed**; both are worth showing verbatim, since they
send the user to different places. Parser diagnostics include the error code and
text offset reported by `jsonc-parser`.

#### Choosing a strategy

`"first-match"` suits config that is small or whose keys travel together — the
winning file is then a deliberate, complete statement, and there is never any
doubt about which file is live. The two merge strategies suit config with
several independent knobs, where a higher-priority file wants to change one and
inherit the rest.

Between them, the question is what a **nested object** means in your config. For
a shape like `{ phoenix: { endpoint, project } }`, setting `phoenix.project` in
a higher-priority file drops the lower-priority `phoenix.endpoint` under
`"shallow-merge"`, and keeps it under `"deep-merge"`. Neither is wrong: pick
`"deep-merge"` when nested keys are independent knobs like any other, and
`"shallow-merge"` when a block is a cohesive unit — a credentials pair, say,
where inheriting half from one file and half from another is worse than
replacing the whole thing.

Both merge strategies share one caveat: **arrays are replaced, never
concatenated**. If your config carries a list, the highest-priority file's list
wins entirely.

Under every strategy, the returned config shares nothing with the `defaults` you
passed in, all the way down — mutating it cannot leak into the module-level
constant your extension keeps them in.

That isolation is a `structuredClone` of `defaults`, so they must be
structured-cloneable: JSON-shaped values, plus `Date`, `Map`, `Set` and friends.
A function throws, and a class instance comes back as a plain object with its
prototype gone. Neither belongs in something that mirrors a `config.jsonc` or
`config.json`.

### `getConfigPaths(extensionId, options?): string[]`

Candidate paths in priority order, whether or not they exist. Useful for an
error message that tells the user where a config file could go.

Expect four paths per included tier, ordered nested JSONC, nested JSON, flat
JSONC, then flat JSON. The project paths are **omitted entirely** when the
working directory is not inside a git repository — a bare
`./.pi/extension-config/...` relative to wherever the agent happens to have been
started is not something anyone means to configure. They are also omitted when
`options.includeProject` is `false`, leaving only the four global candidates.

### `resolveConfigPath(extensionId, options?): string | null`

The highest-priority config file that exists, or `null` when none do. Only
checks existence — a file holding malformed JSON/JSONC is still returned.

### `findGitRoot(startPath): string | null`

Walks up from `startPath` to the enclosing repository root, or `null` if there
isn't one.

`.git` is a directory in a normal clone but a **file** in worktrees and
submodules, so mere existence marks the root. Never add an `isDirectory()` check
here — it breaks both.

### `ConfigLocationOptions`

```ts
interface ConfigLocationOptions {
  cwd?: string;             // where to start looking for the repo root; default process.cwd()
  agentDir?: string;        // overrides the agent directory; intended for tests
  includeProject?: boolean; // include the project tier; default true
}

interface LoadConfigOptions extends ConfigLocationOptions {
  strategy?: "first-match" | "shallow-merge" | "deep-merge"; // default "first-match"
}
```

`includeProject` defaults to `true`; set it to `false` to make
`getConfigPaths()`, `resolveConfigPath()`, and `loadConfig()` use only the
global config tier.

`agentDir` defaults to pi's own `getAgentDir()`, which already honours
`PI_CODING_AGENT_DIR` and expands a leading `~`. Do not re-implement that chain:
pi derives the variable name from its own branding, so a hand-rolled
`process.env.PI_CODING_AGENT_DIR` silently reads the wrong variable under a
rebranded build.

## Design notes

Decisions this library settles once, which the extensions previously each
answered differently:

- **Global tier** — always `getAgentDir()`, never a hand-rolled env chain.
- **No repository** — skip the project tier rather than falling back to `cwd`.
- **Malformed or unreadable file** — fall through to the next candidate with a
    diagnostic, rather than giving up.

Combining files is deliberately *not* one of them: all three strategies are
defensible, they suit different config shapes, and the choice belongs to
whoever wrote the extension. What matters is that the location and detection
rules are identical either way.

## License

MIT
