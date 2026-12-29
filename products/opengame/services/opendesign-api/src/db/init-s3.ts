import { mergedSiteOrigins } from '../auth/browser-origins.js';
import { fileURLToPath } from 'node:url';
import { createS3Client, s3Options } from '../storage/s3.js';

export function corsOrigins(env: NodeJS.ProcessEnv) {
  const origins = new Set<string>();
  for (const value of [env.APP_PUBLIC_ORIGIN || 'http://127.0.0.1:4173', env.PREVIEW_PUBLIC_ORIGIN, ...mergedSiteOrigins(env),
    ...(env.S3_CORS_ALLOWED_ORIGINS ?? '').split(',')]) {
    const origin = value?.trim();
    if (!origin || !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(origin)) continue;
    const url = URL.parse(origin);
    if (url) origins.add(url.origin);
  }
  return [...origins];
}

export async function initS3(env: NodeJS.ProcessEnv) {
  const options = s3Options(env);
  const origins = corsOrigins(env);
  await createS3Client(options).ensureBucketAndCors(origins);
  return { bucket: options.bucket, corsSkipped: options.skipCors, origins };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify({ event: 'init-s3', ok: true, ...await initS3(process.env) }));
  } catch (error) {
    console.error(JSON.stringify({ event: 'init-s3', ok: false, error: error instanceof Error ? error.message : 'S3 initialization failed' }));
    process.exitCode = 1;
  }
}
