/**
 * What a workspace game keeps beside its files: playtest screenshots, the gameplay trailer and the trailer's progress
 * record (OPEND-6399). The desktop keeps them on its disk. The cloud keeps the files in Shelf and the progress record in
 * PostgreSQL, so an API replica that did not make them can still show them, and the server needs no data disk.
 */
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { CancelledGameTrailer, GameTrailer } from '../../shared/game-contract.ts';

/** A trailer's progress record: what the studio shows, plus the run that writes it. */
export type StoredGameTrailer = GameTrailer & {
  runId: string;
  /** The desktop process that runs it; the desktop checks it is still running. */
  ownerPid?: number;
  /** The cloud export that renders it, while it is rendering (OPEND-6533). */
  exportJobId?: string;
  /** When a cloud replica began the current step's long work; other replicas leave it to that one meanwhile (OPEND-6533). */
  claimedAt?: string;
  /** Which cloud step keeps failing in a way a later try may get past, and since when (OPEND-6533). */
  retrying?: { step: string; since: string };
};

/** Where a game's trailer progress is recorded. */
export interface GameTrailerStore {
  /** The latest trailer of the game, or null when none was started. */
  read(gameId: string): Promise<StoredGameTrailer | null>;
  /**
   * Records a new run as the game's trailer, unless another run of the game is still worked on; that run is returned
   * instead, so two servers asked at once start one trailer.
   */
  begin(gameId: string, trailer: StoredGameTrailer): Promise<StoredGameTrailer>;
  /** Records a later state of a run. */
  save(gameId: string, trailer: StoredGameTrailer): Promise<void>;
  /**
   * Records `next` only while the game's trailer is still `expected` (the same run, last saved at `expected.updatedAt`)
   * and running, so a write based on an earlier read never undoes one made since. False when it was not recorded.
   */
  replace(gameId: string, expected: StoredGameTrailer, next: StoredGameTrailer): Promise<boolean>;
  /** Whether the service that runs an unfinished trailer may still be working on it. */
  ownerAlive(gameId: string, trailer: StoredGameTrailer): Promise<boolean>;
  /** Keeps a running trailer marked as worked on until the returned function is called. */
  keepAlive(gameId: string, runId: string): () => void;
  /**
   * Forgets the game's trailers when the game is deleted. Gives the run it cancelled when one was still running and
   * the store keeps it as cancelled (the cloud); nothing otherwise.
   */
  remove(gameId: string): Promise<CancelledGameTrailer | void>;
}

/** Where a game's playtest screenshots and trailer files are kept, by name (`playtests/<file>`, `trailer/<file>`). */
export interface GameMediaStore {
  /** Keeps the local file `file` under `name`, so any replica can read it. */
  keep(gameId: string, name: string, file: string, contentType: string): Promise<void>;
  /** The bytes kept under `name`, or null when there are none. */
  read(gameId: string, name: string): Promise<Buffer | null>;
  /** Forgets the game's files whose name `which` accepts, or every file of the game when it is deleted. */
  remove(gameId: string, which?: (name: string) => boolean): Promise<void>;
}

/** Each owner's trailer progress records in one place (the cloud's PostgreSQL). */
export interface GameTrailerStoresByOwner {
  forOwner(owner: CloudDataOwner): GameTrailerStore;
}
