#!/bin/sh
# The shared API/worker layer pins the artifact independently of registry tags.
set -eu
version='0.1.0-test.4'
integrity='sha512-4JmyMN7VhjlESM7bRxI2Miq3lpnzdcObqciipHCFlLDYabkB2AC8nLzkR3BCYqOIea/6qQclFMLcM301WoJe3Q=='
registry=${OPENGAME_NPM_REGISTRY:?Missing private npm registry}
node - <<'JS'
const value = process.env.OPENGAME_NPM_REGISTRY;
const registry = URL.canParse(value) && new URL(value);
if (!registry || registry.protocol !== 'https:' || registry.username || registry.password ||
    registry.search || registry.hash || /\s/.test(value) || registry.hostname.replace(/\.+$/, '') === 'registry.npmjs.org') {
  throw new Error('Expected a credential-free private HTTPS registry');
}
JS
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
(
  cd "$temp"
  env "npm_config_registry=$registry" "npm_config_@powerformer-internal:registry=$registry" \
    npm pack --silent --ignore-scripts --no-audit --no-fund \
      "@powerformer-internal/vela-sdk@$version" >/dev/null
) || { echo 'Failed to fetch the private Vela SDK' >&2; exit 1; }
archive="$temp/powerformer-internal-vela-sdk-$version.tgz"
node - "$archive" "$integrity" <<'JS'
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const [file, expected] = process.argv.slice(2);
const actual = 'sha512-' + createHash('sha512').update(readFileSync(file)).digest('base64');
if (actual !== expected) throw new Error('Vela SDK archive integrity mismatch');
JS
# Only an approved, digest-pinned, self-contained npm pack may be used.
destination=node_modules/@powerformer-internal/vela-sdk
umask 022
mkdir -p node_modules/@powerformer-internal
mkdir "$destination"
tar -xzf "$archive" --strip-components=1 -C "$destination" package/package.json package/dist
# npm packs may retain 0600 files. The API and worker need read access as node.
find "$destination" -type d -exec chmod 0755 {} +
find "$destination" -type f -exec chmod 0644 {} +
node - "$version" <<'JS'
const pkg = require('./node_modules/@powerformer-internal/vela-sdk/package.json');
if (pkg.name !== '@powerformer-internal/vela-sdk' || pkg.version !== process.argv[2] || Object.keys(pkg.dependencies || {}).length) {
  throw new Error('Expected a self-contained Vela SDK');
}
const { createMediaClient, mediaGuidance, mediaPrepareInput } = require('@powerformer-internal/vela-sdk');
const probe = createMediaClient({auth: 'build-check', baseUrl: 'https://example.invalid'});
const { prepareNodeImage } = require('@powerformer-internal/vela-sdk/node');
if (typeof mediaPrepareInput !== 'function' || typeof mediaGuidance !== 'function' || typeof probe.preflight !== 'function' || typeof probe.submitPrepared !== 'function' || typeof prepareNodeImage !== 'function') {
  throw new Error('Vela SDK must support pending references, preflight, prepared submissions and Node image compression');
}
JS
