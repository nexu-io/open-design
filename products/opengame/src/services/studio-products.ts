import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { STUDIO_PRODUCT_LIMITS, type StudioProduct } from '../../shared/studio-products.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { studioProducts, type StudioProductRow } from '../db/schema/studio-products.ts';

export interface StudioProductImportResult {
  /** Products written by this request. */
  imported: number;
  /** Products whose id the owner already had; the stored copy is kept as is. */
  skipped: number;
  /** Products not written because the owner's library is full. */
  overLimit: number;
}

/** "My products" persistence; every call is scoped to one `(workspaceId, userId)` owner. */
export interface StudioProductStore {
  list(owner: CloudDataOwner): Promise<StudioProduct[]>;
  /** Inserts a new product; a product id the owner already has is a conflict. */
  create(owner: CloudDataOwner, product: StudioProduct): Promise<StudioProduct>;
  /** Replaces an existing product's fields, keeping its creation time. */
  update(owner: CloudDataOwner, product: StudioProduct): Promise<StudioProduct>;
  /** Returns whether a product was removed. */
  remove(owner: CloudDataOwner, productId: string): Promise<boolean>;
  /** Inserts the products the owner does not have yet; repeating the same import writes nothing. */
  importMany(owner: CloudDataOwner, products: readonly StudioProduct[]): Promise<StudioProductImportResult>;
}

type ProductColumns = Pick<StudioProductRow, 'productId' | 'name' | 'url' | 'description' | 'images' | 'createdAtMs'>;

const productColumns = {
  productId: studioProducts.productId,
  name: studioProducts.name,
  url: studioProducts.url,
  description: studioProducts.description,
  images: studioProducts.images,
  createdAtMs: studioProducts.createdAtMs,
};

function toProduct(row: ProductColumns): StudioProduct {
  return {
    id: row.productId,
    name: row.name,
    url: row.url,
    description: row.description,
    images: row.images,
    createdAt: row.createdAtMs,
  };
}

const ownedBy = (owner: CloudDataOwner) => and(
  eq(studioProducts.workspaceId, owner.workspaceId),
  eq(studioProducts.userId, owner.userId),
);

function limitExceeded(): CloudError {
  return new CloudError('INVALID_ARGUMENT', `My products holds up to ${STUDIO_PRODUCT_LIMITS.perOwner} products`, {
    status: 400,
    details: { reason: 'LIMIT_EXCEEDED', limit: STUDIO_PRODUCT_LIMITS.perOwner },
  });
}

type Executor = Pick<Database, 'select' | 'insert'>;

export function createPgStudioProductStore(db: Database): StudioProductStore {
  const ownedCount = async (tx: Executor, owner: CloudDataOwner): Promise<number> => {
    const [row] = await tx.select({ value: count() }).from(studioProducts).where(ownedBy(owner));
    return Number(row?.value ?? 0);
  };

  /** Serializes the limit check and the insert per owner, so concurrent requests cannot pass the cap together. */
  const withOwnerLock = <T>(owner: CloudDataOwner, run: (tx: Executor) => Promise<T>): Promise<T> => db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`studio-products:${owner.workspaceId}:${owner.userId}`}, 0))`);
    return run(tx);
  });

  const insertRow = (owner: CloudDataOwner, product: StudioProduct) => asInsert(studioProducts, {
    workspaceId: owner.workspaceId,
    userId: owner.userId,
    productId: product.id,
    name: product.name,
    url: product.url,
    description: product.description,
    images: product.images,
    createdAtMs: product.createdAt,
  });

  return {
    async list(owner) {
      const rows = await db.select(productColumns)
        .from(studioProducts)
        .where(ownedBy(owner))
        .orderBy(desc(studioProducts.createdAtMs), desc(studioProducts.productId))
        .limit(STUDIO_PRODUCT_LIMITS.perOwner);
      return rows.map(toProduct);
    },

    async create(owner, product) {
      const inserted = await withOwnerLock(owner, async (tx) => {
        if (await ownedCount(tx, owner) >= STUDIO_PRODUCT_LIMITS.perOwner) throw limitExceeded();
        return tx.insert(studioProducts).values(insertRow(owner, product))
          .onConflictDoNothing()
          .returning({ productId: studioProducts.productId });
      });
      if (!inserted.length) {
        throw new CloudError('VERSION_CONFLICT', 'A product with this id already exists', { status: 409 });
      }
      return product;
    },

    async update(owner, product) {
      const [row] = await db.update(studioProducts)
        .set(asUpdate(studioProducts, {
          name: product.name,
          url: product.url,
          description: product.description,
          images: product.images,
          updatedAt: sql`now()`,
        }))
        .where(and(ownedBy(owner), eq(studioProducts.productId, product.id)))
        .returning(productColumns);
      if (!row) throw new CloudError('NOT_FOUND', 'Product not found', { status: 404 });
      return toProduct(row);
    },

    async remove(owner, productId) {
      const removed = await db.delete(studioProducts)
        .where(and(ownedBy(owner), eq(studioProducts.productId, productId)))
        .returning({ productId: studioProducts.productId });
      return removed.length > 0;
    },

    async importMany(owner, products) {
      const unique = [...new Map(products.map(product => [product.id, product])).values()];
      if (!unique.length) return { imported: 0, skipped: 0, overLimit: 0 };
      return withOwnerLock(owner, async (tx) => {
        const existing = new Set((await tx.select({ productId: studioProducts.productId })
          .from(studioProducts)
          .where(and(ownedBy(owner), inArray(studioProducts.productId, unique.map(product => product.id)))))
          .map(row => row.productId));
        // Newest first, so a full library keeps the products the user added most recently.
        const fresh = unique.filter(product => !existing.has(product.id)).sort((a, b) => b.createdAt - a.createdAt);
        const room = fresh.length ? Math.max(0, STUDIO_PRODUCT_LIMITS.perOwner - await ownedCount(tx, owner)) : 0;
        const accepted = fresh.slice(0, room);
        const inserted = accepted.length
          ? await tx.insert(studioProducts).values(accepted.map(product => insertRow(owner, product)))
            .onConflictDoNothing()
            .returning({ productId: studioProducts.productId })
          : [];
        return {
          imported: inserted.length,
          skipped: existing.size + accepted.length - inserted.length,
          overLimit: fresh.length - accepted.length,
        };
      });
    },
  };
}
