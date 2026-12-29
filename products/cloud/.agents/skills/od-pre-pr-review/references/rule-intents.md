# Rule intents for pre-PR review

Use the repository's configured boundaries, actual file responsibilities, and owner-reviewed lint configuration to check applicability and exceptions. Check repository-specific conventions in the root `AGENTS.md` Rules section the same way.

## [`od/no-product-literal`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-product-literal.md)

- **Intent.** Use manifests, the registry, or capabilities to keep runtime behavior generic across products.
- **Look for.** Product-specific behavior selected via an aliased ID, concatenated name, or hard-coded dispatch table indexed by the current product.
- **Allow.** Registry or identity mappings to manifests, declarations and fixtures that use IDs as data, and domain terms such as `game` or `motion` when they describe domain data.

## [`od/no-shell-imports-product`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-shell-imports-product.md)

- **Intent.** The shell loads products through the registry and interacts through shared contracts and the shell SDK.
- **Look for.** Shell code importing a product via a dynamic import outside the registry, an unrecognized alias, or an intermediate module that re-exports product implementation.
- **Allow.** Registry entries that load the manifest's exposed product, type-only imports, shared contracts and the shell SDK, and imports within a product. Confirm the configured shell and product boundaries.

## [`od/no-locale-branch`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-locale-branch.md)

- **Intent.** Render the same user-facing message through one i18n key defined for every supported locale.
- **Look for.** A component choosing language-specific strings with a regex, a locale alias from another module, or a conditional selecting properties of an imported JSON file.
- **Allow.** Catalog lookup by locale, validation and comparison of locales, formatting or locale-keyed lookup for non-copy values, and selecting translation keys for different business states.

## [`od/no-raw-storage`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-raw-storage.md)

- **Intent.** Use the storage wrapper or shell SDK to scope keys per product, handle browser failures, and centralize migrations.
- **Look for.** Feature code reading or writing browser storage through an alias for the global object, a computed key such as `window[storageName]`, or a helper that bypasses the approved wrapper.
- **Allow.** The repository's exempted storage wrapper, ordinary same-named objects, and repository-approved tests that inspect global storage to assert isolation.

## [`od/no-swallowed-catch`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-swallowed-catch.md)

- **Intent.** Propagate consequential failures, return an explicit error result, log or report them, or recover with a valid fallback.
- **Look for.** A rejection handler returning an aliased empty value, a helper discarding the error, or a failed write that still produces a success result.
- **Allow.** Side-effect-free probes, best-effort cleanup, a usable fallback, and intentional fail-open behavior with a specific `// fail-open: <reason>`. Check whether an optional input is absent or an expected input failed to load or parse.

## [`od/no-raw-fetch`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-raw-fetch.md)

- **Intent.** Send service requests through the typed API client so they inherit routing, auth, error mapping, retries, and telemetry.
- **Look for.** A feature calling native `fetch` through an alias, a forwarding wrapper, or a default parameter that supplies the global implementation.
- **Allow.** The API client layer, approved server-side upstream adapters, test doubles, and framework request handlers such as Hono `app.fetch`.

## [`od/no-api-path-literal`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-api-path-literal.md)

- **Intent.** Build API URLs in the client layer and keep server route definitions at the routing boundary.
- **Look for.** A feature reconstructing an API path by joining prefix fragments, filling in a template from constants, or pulling endpoint strings from a feature-local table.
- **Allow.** Client URL helpers, route registration and dispatch, and owner-reviewed exemptions such as independent contract test expectations or gateway and proxy configuration that owns routing.

## [`od/no-window-bus`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-window-bus.md)

- **Intent.** Share application state through a typed store, context, or a module's API. Use the typed event registry for cross-app events.
- **Look for.** A global alias or helper publishing or subscribing to an application event, including custom names made entirely of letters.
- **Allow.** Standard DOM events, element-level events, and runtime or registry events covered by the repository's `allowEvents` or approved override.

## [`od/no-process-env`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-process-env.md)

- **Intent.** Declare and parse environment variables in the owning runtime's env registry and consume its typed exports.
- **Look for.** Business code reading from an alias of the process object or accessing its environment via a computed property or reflection.
- **Allow.** The env registry, owner-approved build scripts or configuration, and ordinary same-named objects. Pure environment forwarding at a child-process boundary may be legitimate under the repository's configuration.

## [`od/no-error-message-match`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-error-message-match.md)

- **Intent.** Classify, retry, and recover using a stable error code, typed error, or structured result.
- **Look for.** Decisions based on reconstructed wording, aliases passed between modules, or a table indexed by error message text.
- **Allow.** Display, logging, and checks for the presence of a message. An approved boundary adapter can map text-only third-party diagnostics to codes. Prefer structured upstream signals when available.

## [`od/no-cjk-literal`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-cjk-literal.md)

- **Intent.** Translate user-facing copy through the catalog and use English for logs, errors, and identifiers.
- **Look for.** Hard-coded Chinese, Japanese, or Korean copy in runtime strings or JSX, including text assembled from numeric code points or decoded at runtime.
- **Allow.** The repository's translation catalogs, tests and fixtures, comments, type-only literals, and native language labels in approved locale data modules.

## [`od/no-constant-flag`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-constant-flag.md)

- **Intent.** Use a registry flag with an owner, expiry, and default off for temporary toggles. Implement settled behavior directly.
- **Look for.** An effectively constant flag hidden inside a function, a computed boolean, or a fixed configuration value that keeps a dead feature branch.
- **Allow.** Business predicates, domain data, and values that vary with runtime configuration, permissions, or component state. Name ordinary constants according to their purpose.

## [`od/no-commented-out-code`](https://github.com/nexu-io/od-harness/blob/main/docs/rules/no-commented-out-code.md)

- **Intent.** Remove inactive implementation and rely on Git history to recover it.
- **Look for.** A recoverable implementation in a comment mixed with prose that prevents the whole comment from parsing as code.
- **Allow.** Comments explaining constraints, API documentation and JSDoc `@example`, tooling directives, and examples in documentation or tests.
