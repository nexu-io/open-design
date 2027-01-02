import { attributedEntryIdFor, type ProductId } from '../../shared/product-identity.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { LOCALIZED_PRICING_PREFIXES } from '../../shared/pricing-locales.ts';

const PUBLIC_PRICING_TARGET_PREFIXES = ['/pricing', '/plans', ...LOCALIZED_PRICING_PREFIXES] as const;

export function isPublicPricingTargetPath(targetPath: string): boolean {
  const parsed = URL.parse(targetPath, 'https://example.invalid');
  if (!parsed) return false;
  const normalized = parsed.pathname.replace(/\/+$/, '') || '/';
  return PUBLIC_PRICING_TARGET_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

const AMR_TARGET_PATH_LIMIT = 1024;

function fitsTicket(target: URL): boolean {
  return target.pathname.length + target.search.length <= AMR_TARGET_PATH_LIMIT;
}

export function normalizePricingTicket(target: URL, product: ProductId): void {
  // AMR accepts only the Chinese locale prefix. Other locales reach Pricing
  // through the landing page's explicit language hint after workspace binding.
  const prefix = LOCALIZED_PRICING_PREFIXES.find((path) =>
    target.pathname === path || target.pathname.startsWith(path + '/'));
  const localized = prefix && prefix !== '/zh/pricing';
  if (localized) {
    target.pathname = '/pricing' + target.pathname.slice(prefix.length);
    // Preserve the existing ticket when omitting the language hint alone is sufficient.
    const fitsWithoutHint = fitsTicket(target);
    target.searchParams.set('od_locale', prefix.split('/')[1]!);
    if (fitsWithoutHint && !fitsTicket(target)) target.searchParams.delete('od_locale');
  }
  if (fitsTicket(target)) return;

  // Only shorten a ticket that would otherwise fail. Without a matching attribution
  // cookie, the receiver may use the product-prefixed ID instead of the raw UUID.
  const params = target.searchParams;
  const entry = params.get('entry_id');
  const attributed = params.get('od_entry_id');
  if (params.get('od_origin') === product && isUuid(entry) && attributed !== entry &&
      attributed === attributedEntryIdFor(product, entry)) {
    params.delete('entry_id');
    if (fitsTicket(target)) return;
  }

  // Defer language selection only when it restores a valid, still-bound ticket.
  if (!localized) return;
  const fallback = new URL(target);
  fallback.searchParams.delete('od_locale');
  if (!fitsTicket(fallback) && fallback.pathname === '/pricing/') fallback.pathname = '/pricing';
  if (fitsTicket(fallback)) {
    target.pathname = fallback.pathname;
    target.search = fallback.search;
  }
}
