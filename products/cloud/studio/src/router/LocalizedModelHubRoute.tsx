import { useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { localizedModelHubPath, localizedModelHubRedirect, localizedModelHubSeoLinks, parseLocalizedModelHubPath } from '../../../shared/localized-model-hub';
import { useI18n } from '../i18n/I18n';

/** Only these landing pages select a language by URL. Other routes keep the existing preference flow. */
export function LocalizedModelHubRoute() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const { locale, setRouteLocale, clearRouteLocale } = useI18n();
  const route = parseLocalizedModelHubPath(pathname);
  const routeLocale = route?.locale;
  const slug = route?.slug;
  const redirect = localizedModelHubRedirect(pathname, search, hash, locale);

  useEffect(() => {
    if (!routeLocale || !slug) {
      clearRouteLocale();
      return;
    }
    setRouteLocale(routeLocale, next => {
      const target = localizedModelHubPath(next, slug);
      if (target !== pathname) void navigate(target + search + hash, { replace: true, state });
    });
  }, [routeLocale, slug, pathname, search, hash, state, navigate, setRouteLocale, clearRouteLocale]);

  useEffect(() => () => clearRouteLocale(), [clearRouteLocale]);

  useEffect(() => {
    if (!routeLocale) return;
    // Replace server-rendered links on SPA entry and clean them up on exit.
    document.head.querySelectorAll('[data-localized-model-hub]').forEach(link => link.remove());
    const links = localizedModelHubSeoLinks(pathname, window.location.origin).map(({ rel, href, hreflang }) => {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      if (hreflang) link.hreflang = hreflang;
      link.setAttribute('data-localized-model-hub', '');
      document.head.append(link);
      return link;
    });
    return () => links.forEach(link => link.remove());
  }, [pathname, routeLocale]);

  return redirect ? <Navigate to={redirect} replace state={state} /> : null;
}
