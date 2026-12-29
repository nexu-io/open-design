export interface ShareAuthUserLike {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
}

export interface ShareAuthStateLike {
  isAuthenticated: boolean;
  isLoading: boolean;
  isSessionError: boolean;
  isSessionRetrying: boolean;
  user: ShareAuthUserLike | null;
}

export function useAuth(): ShareAuthStateLike {
  return {
    isAuthenticated: false,
    isLoading: false,
    isSessionError: false,
    isSessionRetrying: false,
    user: null,
  };
}
