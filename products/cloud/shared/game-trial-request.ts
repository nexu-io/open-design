export interface GameTrialRequest {
  seed: string;
  limit: number;
  currentId?: string | null;
  excludeIds: string[];
  reactions: Record<string, 'like' | 'dislike'>;
}

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;

export function isGameTrialRequest(value: unknown): value is GameTrialRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<GameTrialRequest>;
  return typeof request.seed === 'string' && request.seed.length > 0 && request.seed.length <= 256
    && typeof request.limit === 'number' && Number.isInteger(request.limit) && request.limit >= 1 && request.limit <= 8
    && (request.currentId == null || validId(request.currentId))
    && Array.isArray(request.excludeIds) && request.excludeIds.length <= 1024 && request.excludeIds.every(validId)
    && !!request.reactions && typeof request.reactions === 'object' && !Array.isArray(request.reactions)
    && Object.entries(request.reactions).every(([id, reaction]) => validId(id) && (reaction === 'like' || reaction === 'dislike'));
}
