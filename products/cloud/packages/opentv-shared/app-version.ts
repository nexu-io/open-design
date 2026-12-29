import packageJson from './package.json' with { type: 'json' };

// Vite and esbuild both inline the package version.
export const BUILD_VERSION = packageJson.version;
