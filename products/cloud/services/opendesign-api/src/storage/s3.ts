import { createHash, createHmac } from 'node:crypto';
import { credentialSource, type CredentialSource } from './credentials.js';

export type S3Options = CredentialSource & {
  endpoint: string;
  publicEndpoint?: string;
  bucket: string;
  region: string;
  forcePathStyle?: boolean;
  skipCors?: boolean;
};

export function s3Options(env: NodeJS.ProcessEnv): S3Options {
  const region = env.S3_REGION || env.AWS_REGION || 'us-east-1';
  return {
    region, bucket: env.S3_BUCKET || 'opendesign',
    endpoint: env.S3_ENDPOINT || `https://s3.${region}.amazonaws.com`,
    ...(env.S3_PUBLIC_ENDPOINT && { publicEndpoint: env.S3_PUBLIC_ENDPOINT }),
    ...credentialSource(env, region),
    forcePathStyle: env.S3_ENDPOINT ? env.S3_FORCE_PATH_STYLE !== 'false' : env.S3_FORCE_PATH_STYLE === 'true',
    skipCors: env.S3_SKIP_CORS === 'true',
  };
}

function encode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function hash(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: string | Buffer, value: string) {
  return createHmac('sha256', key).update(value).digest();
}

function corsXml(origins: readonly string[]) {
  if (!origins.length) throw new Error('Missing S3 CORS origins');
  const tags = (name: string, values: readonly string[]) => values.map(value =>
    `<${name}>${value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</${name}>`).join('');
  return '<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule>' +
    tags('AllowedOrigin', origins) + tags('AllowedMethod', ['GET', 'HEAD', 'PUT']) +
    tags('AllowedHeader', ['Range', 'If-None-Match', 'If-Match', 'Content-Type', 'Content-Length']) +
    tags('ExposeHeader', ['Content-Range', 'Content-Length', 'Accept-Ranges', 'ETag', 'Content-Type']) +
    '<MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>';
}

export function createS3Client(options: S3Options, now = () => new Date()) {
  const { bucket, region, endpoint, publicEndpoint } = options;
  if (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(bucket) || bucket.includes('..')) throw new Error('Invalid S3 bucket');

  function bucketUrl(base: string) {
    const url = URL.parse(base);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid S3 endpoint');
    }
    const prefix = url.pathname.replace(/\/+$/, '');
    if (options.forcePathStyle === false) {
      url.hostname = bucket + '.' + url.hostname;
      if (!url.hostname.startsWith(bucket + '.')) throw new Error('Invalid virtual S3 host');
      url.pathname = prefix || '/';
    } else {
      url.pathname = prefix + '/' + bucket;
    }
    return url;
  }
  const internal = bucketUrl(endpoint);
  const external = bucketUrl(publicEndpoint ?? endpoint);

  type SignOptions = {
    body?: string | Uint8Array;
    expires?: number;
    query?: string;
    headers?: Record<string, string | undefined>;
  };

  async function sign(method: string, key: string | undefined, opts: SignOptions = {}) {
    const { body = '', expires, query, headers: extraHeaders } = opts;
    const url = new URL(expires === undefined ? internal : external);
    if (key !== undefined) {
      const parts = key.split('/');
      if (!key || parts.some(p => p === '.' || p === '..')) throw new Error('Invalid S3 key');
      url.pathname = url.pathname.replace(/\/$/, '') + '/' + parts.map(encode).join('/');
    }
    const { accessKeyId, secretAccessKey, sessionToken } = 'resolveCredentials' in options
      ? await options.resolveCredentials(now()) : options;
    const date = now().toISOString().replace(/[-:]|\.\d{3}/g, '');
    const day = date.slice(0, 8);
    const scope = day + '/' + region + '/s3/aws4_request';
    const credential = accessKeyId + '/' + scope;
    const algorithm = 'AWS4-HMAC-SHA256';
    const headers: Record<string, string> = {};
    let payload = 'UNSIGNED-PAYLOAD';
    if (expires !== undefined) {
      if (!Number.isInteger(expires) || expires < 1 || expires > 604800) throw new Error('Invalid S3 expiry');
      url.search = `X-Amz-Algorithm=${algorithm}&X-Amz-Credential=${encode(credential)}` +
        `&X-Amz-Date=${date}&X-Amz-Expires=${expires}` +
        (sessionToken ? `&X-Amz-Security-Token=${encode(sessionToken)}` : '') + '&X-Amz-SignedHeaders=host';
    } else {
      payload = hash(body);
      headers['x-amz-content-sha256'] = payload;
      headers['x-amz-date'] = date;
      if (sessionToken) headers['x-amz-security-token'] = sessionToken;
      if (query) url.search = query;
      if (extraHeaders) {
        for (const [name, value] of Object.entries(extraHeaders)) {
          if (value !== undefined) headers[name.toLowerCase()] = value;
        }
      }
    }
    const fields: Record<string, string> = { host: url.host, ...headers };
    const names = Object.keys(fields).sort();
    const canonicalHeaders = names.map(name => name + ':' + fields[name] + '\n').join('');
    const signed = names.join(';');
    const canonical = [method, url.pathname, url.search.slice(1), canonicalHeaders, signed, payload].join('\n');
    const signingKey = [day, region, 's3', 'aws4_request'].reduce<Buffer>(
      (key, part) => hmac(key, part), Buffer.from('AWS4' + secretAccessKey));
    const signature = hmac(signingKey, [algorithm, date, scope, hash(canonical)].join('\n')).toString('hex');
    if (expires !== undefined) url.search += '&X-Amz-Signature=' + signature;
    else headers.authorization = `${algorithm} Credential=${credential}, SignedHeaders=${signed}, Signature=${signature}`;
    return { url, headers };
  }

  type RequestOptions = {
    body?: string | Uint8Array;
    query?: string;
    headers?: Record<string, string | undefined>;
    signal?: AbortSignal;
    allowNotFound?: boolean;
  };

  async function request(method: string, key?: string, opts: RequestOptions = {}) {
    const { body, query, headers: extraHeaders, signal = AbortSignal.timeout(30000), allowNotFound = false } = opts;
    const { url, headers } = await sign(method, key, {
      ...(body !== undefined && { body }),
      ...(query !== undefined && { query }),
      ...(extraHeaders !== undefined && { headers: extraHeaders }),
    });
    const fetchBody = body === undefined
      ? undefined
      : typeof body === 'string'
        ? body
        : (body as Uint8Array<ArrayBuffer>);
    const response = await fetch(url, {
      method,
      headers,
      redirect: 'error',
      signal,
      ...(fetchBody !== undefined && { body: fetchBody }),
    });
    if ((method === 'HEAD' || allowNotFound) && response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      const error = await response.text();
      if (method === 'PUT' && body === undefined && response.status === 409 && /<Code>\s*BucketAlreadyOwnedByYou\s*<\/Code>/.test(error)) {
        return response;
      }
      throw new Error(`S3 ${method} failed (${response.status})`);
    }
    if (method === 'PUT') await response.body?.cancel();
    return response;
  }

  return {
    async headBucket(signal?: AbortSignal) {
      return !!await request('HEAD', undefined, { ...(signal && { signal }) });
    },
    async ensureBucketAndCors(origins: readonly string[]) {
      if (!await request('HEAD')) await request('PUT');
      if (!options.skipCors) {
        const xml = corsXml(origins);
        await request('PUT', undefined, {
          body: xml,
          query: 'cors=',
          headers: {
            'content-md5': createHash('md5').update(xml).digest('base64'),
            'content-type': 'application/xml',
          },
        });
      }
    },
    presignPutObject: async (key: string, expires = 900) => (await sign('PUT', key, { expires })).url.href,
    presignGetObject: async (key: string, expires = 900) => (await sign('GET', key, { expires })).url.href,
    async headObject(key: string, signal?: AbortSignal) {
      const response = await request('HEAD', key, { ...(signal && { signal }) });
      return response && { sizeBytes: Number(response.headers.get('content-length') ?? NaN), etag: response.headers.get('etag') };
    },
    async putObject(
      key: string,
      body: Buffer | Uint8Array,
      putOptions?: { contentType?: string; cacheControl?: string; signal?: AbortSignal },
    ) {
      await request('PUT', key, {
        body,
        ...(putOptions?.signal && { signal: putOptions.signal }),
        headers: {
          ...(putOptions?.contentType && { 'content-type': putOptions.contentType }),
          ...(putOptions?.cacheControl && { 'cache-control': putOptions.cacheControl }),
        },
      });
    },
    async getObject(key: string) {
      const response = await request('GET', key);
      if (!response?.body) throw new Error('Missing S3 object body');
      return response.body;
    },
    async getObjectOptional(key: string, signal?: AbortSignal) {
      const response = await request('GET', key, {
        allowNotFound: true,
        ...(signal && { signal }),
      });
      if (!response) return null;
      if (!response.body) throw new Error('Missing S3 object body');
      const rawLength = response.headers.get('content-length');
      const parsedLength = rawLength !== null && rawLength.trim() !== '' ? Number(rawLength) : undefined;
      const contentType = response.headers.get('content-type')?.trim() || undefined;
      return {
        body: response.body as ReadableStream<Uint8Array>,
        ...(parsedLength !== undefined && Number.isFinite(parsedLength) && parsedLength >= 0 && { contentLength: parsedLength }),
        ...(contentType && { contentType }),
      };
    },
  };
}
