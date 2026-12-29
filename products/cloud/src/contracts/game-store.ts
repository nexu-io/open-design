/**
 * Where workspace games keep their metadata and creation receipts (OPEND-6399). The desktop keeps them as files in
 * the games folder; the cloud keeps them in PostgreSQL so every API replica reads and writes the same games. Records
 * are opaque JSON here: the game service owns their shape.
 */

/** A workspace game's metadata (`game.json`). */
export interface StoredGameRecord {
  id: string;
  [field: string]: unknown;
}

/**
 * What a create or remix request recorded under its request key: first the intent, then the completion, which adds
 * the attempt that created the game and its result.
 */
export interface GameReceiptRecord {
  fingerprint: string;
  gameId: string;
  attemptId?: string;
  [field: string]: unknown;
}

/** Thrown by `GameStore.installIntent` when the request key was recorded for a different request. */
export const GAME_RECEIPT_CONFLICT = 'GAME_RECEIPT_CONFLICT';

/** Thrown by `GameStore.save` when the game was saved elsewhere since the record a save is based on was read. */
export const GAME_SAVE_CONFLICT = 'GAME_SAVE_CONFLICT';

export interface GameStore {
  /** The game's metadata, or null when there is no such game. */
  read(gameId: string): Promise<StoredGameRecord | null>;
  /** The IDs of every game. */
  ids(): Promise<string[]>;
  /**
   * Saves the game's metadata. `basis` is the record this store read that the save changes: when another process
   * saved the game since that read, the save is refused with `GAME_SAVE_CONFLICT`. After a save, `game` and `basis`
   * count as read at the saved version. A store kept by one process alone may ignore `basis`. When there is no such
   * game, for example because it was deleted since, the save writes nothing and is refused with `ENOENT`.
   */
  save(game: StoredGameRecord, basis?: StoredGameRecord): Promise<void>;
  /** Removes the game's metadata; nothing happens when there is none. */
  remove(gameId: string): Promise<void>;

  /** The intent recorded under `key`, or undefined. */
  readIntent(key: string): Promise<GameReceiptRecord | undefined>;
  /**
   * Records `intent` under `key` unless an intent is recorded there, and returns the recorded one. Throws
   * `GAME_RECEIPT_CONFLICT` when the recorded intent has another fingerprint.
   */
  installIntent(key: string, intent: GameReceiptRecord): Promise<GameReceiptRecord>;
  /** The completion recorded under `key`, or undefined. */
  readCompletion(key: string): Promise<GameReceiptRecord | undefined>;
  /**
   * Records `completion` under `key` together with `game`, the game it created, unless a completion is recorded
   * there; returns the recorded completion. `stage` is the folder holding the game's files for this attempt.
   */
  complete(key: string, completion: GameReceiptRecord, game: StoredGameRecord, stage: string): Promise<GameReceiptRecord>;
  /**
   * Makes the game of `completion`, recorded under `key`, available, moving the files of its attempt into place, and
   * returns the game kept under its ID: null when the game was deleted since.
   */
  settle(key: string, completion: GameReceiptRecord): Promise<StoredGameRecord | null>;
  /** Adds `game`, created without a request key, with the files staged in folder `stage`. */
  place(game: StoredGameRecord, stage: string): Promise<void>;

  /** Runs `work` while no other process delivers the same game. */
  withDeliveryLock<T>(gameId: string, work: () => Promise<T>): Promise<T>;
}

/** The person a game belongs to in the cloud. */
export interface GameOwner {
  workspaceId: string;
  userId: string;
  memberId?: string | null;
}

export interface GameVisibilityRecord {
  readonly gameId: string;
  readonly workspaceId: string;
  readonly ownerUserId: string;
  readonly visibility: 'private' | 'team';
}

/** Every person's games, read only, for services that serve games by ID alone such as play, publish and search. */
export interface GameReadersByOwner {
  forOwner(owner: GameOwner): Pick<GameStore, 'read' | 'ids'>;
  /** The people who keep a game with this ID, in a stable order. */
  ownersOf(gameId: string): Promise<GameOwner[]>;
  /** Updates a game's visibility (`private` | `team`) inside a workspace when supported by the backing store. */
  updateVisibility?(
    workspaceId: string,
    actorUserId: string,
    gameId: string,
    visibility: 'private' | 'team',
    options?: { workspaceType?: 'personal' | 'team'; canManageOthers?: boolean },
  ): Promise<GameVisibilityRecord | null>;
}

/** The game stores of every person. */
export interface GameStoresByOwner extends GameReadersByOwner {
  forOwner(owner: GameOwner): GameStore;
}
