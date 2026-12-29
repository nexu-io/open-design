import type { Redis } from 'ioredis';
import type { PrismPublicationIndex } from '../../shared/prism-game-templates.ts';

/** Gallery pins circulate in open pages and Agent conversations, so keep their version files resolvable for a month. */
export const PRISM_PUBLICATION_INDEX_TTL_SEC = 30 * 24 * 60 * 60;

export function prismPublicationIndexKey(environment: string, publicationId: string): string {
  return `om:prism-game:publication:${environment}:${publicationId}`;
}

/** Shares the publication-to-version-file map between API replicas. */
export class RedisPrismPublicationIndex implements PrismPublicationIndex {
  private readonly redis: Redis;
  private readonly ttlSec: number;

  constructor(redis: Redis, ttlSec = PRISM_PUBLICATION_INDEX_TTL_SEC) {
    this.redis = redis;
    this.ttlSec = ttlSec;
  }

  async remember(environment: string, publicationId: string, mainUrl: string): Promise<void> {
    await this.redis.set(prismPublicationIndexKey(environment, publicationId), mainUrl, 'EX', this.ttlSec);
  }

  async lookup(environment: string, publicationId: string): Promise<string | undefined> {
    return (await this.redis.get(prismPublicationIndexKey(environment, publicationId))) ?? undefined;
  }
}
