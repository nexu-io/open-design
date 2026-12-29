#!/bin/sh
set -eu

# Only the internal SDK scope uses this registry. Keep its URL out of npm's
# command line and the generated node_modules/.package-lock.json in images.
node -e '
  const value = process.env.OPENGAME_NPM_REGISTRY;
  const url = value && URL.canParse(value) && new URL(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || /\s/.test(value)) {
    console.error("Set OPENGAME_NPM_REGISTRY to the credential-free HTTPS URL supplied by the cloud maintainer.");
    process.exit(1);
  }
'
env "npm_config_@powerformer-internal:registry=$OPENGAME_NPM_REGISTRY" \
  npm ci --omit-lockfile-registry-resolved --no-audit --no-fund "$@"

# The internal SDKs are optional dependencies so public source installs succeed
# without them; npm skips an optional package it cannot fetch. Cloud, CI and
# desktop builds need both, so fail instead of shipping an install without them.
node -e '
  const { readFileSync } = require("node:fs");
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages;
  const missing = ["pilot-sdk", "shelf-sdk"].map(name => "@powerformer-internal/" + name).filter(name => {
    try { return JSON.parse(readFileSync("node_modules/" + name + "/package.json", "utf8")).version !== lock["node_modules/" + name].version; }
    catch { return true; }
  });
  if (missing.length) {
    console.error("Internal SDK install incomplete: " + missing.join(", ") + " missing or at an unexpected version. Check OPENGAME_NPM_REGISTRY access.");
    process.exit(1);
  }
'
