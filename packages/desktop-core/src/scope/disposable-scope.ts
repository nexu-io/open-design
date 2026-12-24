export type ScopeKind = "app" | "account" | "window" | "view" | "doc-generation";

export interface DisposableResource {
  dispose(): void;
}

/**
 * Dual-axis hierarchical scope tree with synchronous <1ms cascading revocation.
 * Supports TC39 explicit resource management ([Symbol.dispose]) and AbortSignal.any() intersections.
 */
export class DisposableScope implements Disposable {
  public readonly kind: ScopeKind;
  public readonly id: string;
  private readonly controller: AbortController;
  private readonly effectiveSignal: AbortSignal;
  private readonly cleanups = new Set<() => void>();
  private readonly children = new Set<DisposableScope>();
  private disposed = false;

  public constructor(kind: ScopeKind, id: string, parents: readonly DisposableScope[] = []) {
    this.kind = kind;
    this.id = id;
    this.controller = new AbortController();

    const parentSignals = parents.map((parent) => parent.signal);
    this.effectiveSignal =
      parentSignals.length === 0
        ? this.controller.signal
        : AbortSignal.any([this.controller.signal, ...parentSignals]);

    for (const parent of parents) {
      parent.attachChild(this);
    }

    if (this.effectiveSignal.aborted) {
      this.dispose("parent_already_disposed");
    }
  }

  public get signal(): AbortSignal {
    return this.effectiveSignal;
  }

  public get isDisposed(): boolean {
    return this.disposed || this.effectiveSignal.aborted;
  }

  public createChild(kind: ScopeKind, id: string): DisposableScope {
    return new DisposableScope(kind, id, [this]);
  }

  public static intersect(
    kind: ScopeKind,
    id: string,
    accountScope: DisposableScope,
    viewScope: DisposableScope,
  ): DisposableScope {
    return new DisposableScope(kind, id, [accountScope, viewScope]);
  }

  public addCleanup(cleanup: () => void): () => void {
    if (this.isDisposed) {
      cleanup();
      return () => {};
    }
    this.cleanups.add(cleanup);
    return () => {
      this.cleanups.delete(cleanup);
    };
  }

  public addResource(resource: DisposableResource): void {
    this.addCleanup(() => resource.dispose());
  }

  public dispose(reason = "scope_disposed"): void {
    if (this.disposed) return;
    this.disposed = true;

    // Mark all intersecting scopes unusable before calling any user cleanup.
    this.controller.abort(reason);
    const errors: unknown[] = [];
    for (const child of [...this.children]) {
      try {
        child.dispose(reason);
      } catch (error) {
        errors.push(error);
      }
    }
    this.children.clear();

    const toRun = [...this.cleanups].reverse();
    this.cleanups.clear();
    for (const cleanup of toRun) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "Scope cleanup failed");
  }

  public [Symbol.dispose](): void {
    this.dispose("using_scope_exit");
  }

  private attachChild(child: DisposableScope): void {
    if (this.isDisposed) {
      child.dispose("parent_disposed");
      return;
    }
    this.children.add(child);
    child.addCleanup(() => {
      this.children.delete(child);
    });
  }
}
