import { PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { publicSite } from '../public-site.ts';
import { storage } from './index.ts';

// Explicit provisioning step only. API and worker startup never mutate bucket policy.
export function bucketCors(env: NodeJS.ProcessEnv) {
  const { allowedOrigins } = publicSite(env);
  return new PutBucketCorsCommand({
    Bucket: env.S3_BUCKET,
    CORSConfiguration: { CORSRules: [{
      AllowedOrigins: allowedOrigins,
      AllowedMethods: ['GET', 'HEAD', 'PUT'],
      AllowedHeaders: ['Content-Type', 'Range', 'x-amz-*'],
      ExposeHeaders: ['ETag', 'Content-Range', 'Accept-Ranges'],
      MaxAgeSeconds: 3600,
    }] },
  });
}

if (import.meta.main) {
  const { client } = storage(process.env);
  try {
    await client.send(bucketCors(process.env));
  } finally {
    client.destroy();
  }
}
