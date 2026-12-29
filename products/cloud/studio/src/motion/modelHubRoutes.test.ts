import { expect, it, vi } from 'vitest';
import { MODEL_HUB_LOCALES } from '../../../shared/localized-model-hub';
import { languages } from '../i18n/manifest';
import { resolveInitialI18nNamespaces, resolveInitialRoutePreloadKey } from '../router/lazyPages';
import { isStandaloneSpaPath } from '../../../shared/spa-routes';
import { modelHubs } from './modelHubs';
import { modelHubCategoryRoutes, modelHubRouteIds, resolveModelHubRoute } from './modelHubRoutes';
import { isUnsettledModelHubHref, readWorkspacePage, workspacePageHref } from './workspacePageRouting';

const read = (href: string) => {
  const url = new URL(href, 'http://localhost');
  return readWorkspacePage(url.search, url.hash, url.pathname);
};
const canonical = (href: string) => workspacePageHref(new URL(href, 'http://localhost').href, {});
const unsettled = (href: string) => {
  const url = new URL(href, 'http://localhost');
  return isUnsettledModelHubHref(url.search, url.hash, url.pathname);
};

it('lists exactly the hubs that have a page', () => {
  expect([...modelHubRouteIds].sort()).toEqual(modelHubs.map(hub => hub.id).sort());
  for (const target of Object.values(modelHubCategoryRoutes)) expect(modelHubRouteIds).toContain(target);
  expect(resolveModelHubRoute('constructor')).toBeNull();
});

it('opens Explore, where the hubs are listed, for a bare /model-hub', () => {
  const page = read('/model-hub');
  expect(page.modelHub).toBeNull();
  expect(page.explore).toBe(true);
  expect(page.motion).toBe(false);
  expect(isStandaloneSpaPath('/model-hub')).toBe(true);
  expect(unsettled('/model-hub')).toBe(true);
  expect(canonical('/model-hub')).toBe('/explore');
  expect(canonical('/?page=model-hub')).toBe('/explore');
});

it.each(Object.entries(modelHubCategoryRoutes))('opens the %s hub for /model-hub/%s', (category, hub) => {
  const page = read(`/model-hub/${category}`);
  expect(page.modelHub).toBe(hub);
  expect(page.explore).toBe(false);
  expect(isStandaloneSpaPath(`/model-hub/${category}`)).toBe(true);
  expect(unsettled(`/model-hub/${category}`)).toBe(true);
  expect(canonical(`/model-hub/${category}?embed=1`)).toBe(`/model-hub/${hub}?embed=1`);
  expect(read(`/models/hub/${category}`).modelHub).toBe(hub);
});

it('returns to Explore instead of a dead page for an unknown hub or category', () => {
  for (const href of ['/model-hub/nope', '/models/hub/nope', '/?page=model-hub&hub=nope']) {
    const page = read(href);
    expect(page.modelHub).toBeNull();
    expect(page.explore).toBe(true);
    expect(unsettled(href)).toBe(true);
    expect(canonical(href)).toBe('/explore');
  }
  expect(isStandaloneSpaPath('/model-hub/nope')).toBe(true);
});

it('keeps the ?hub= entry working and leaves canonical hub URLs alone', () => {
  expect(read('/?page=model-hub&hub=gemini-4').modelHub).toBe('gemini-4');
  expect(read('/?page=model-hub&hub=image').modelHub).toBe('gpt-image-2-6');
  expect(canonical('/?page=model-hub&hub=gemini-4')).toBe('/model-hub/gemini-4');
  for (const id of modelHubRouteIds) {
    expect(read(`/model-hub/${id}`).modelHub).toBe(id);
    expect(unsettled(`/model-hub/${id}`)).toBe(false);
    if (id !== 'nano-banana-3') expect(canonical(`/model-hub/${id}`)).toBe(`/model-hub/${id}`);
  }
  expect(unsettled('/explore')).toBe(false);
});

it('matches the current Studio locale enumeration and preloads the NB3 hub for every language', () => {
  expect(MODEL_HUB_LOCALES).toEqual(languages.map(language => language.locale));
  for (const locale of MODEL_HUB_LOCALES) {
    const path = `/${locale}/models/nano-banana-3`;
    expect(read(path)).toMatchObject({ modelHub: 'nano-banana-3', modelOverview: null, notFound: false });
    expect(canonical(path)).toBe(path);
    expect(resolveInitialRoutePreloadKey(path, '')).toBe('modelHub');
    expect(resolveInitialI18nNamespaces(path, '')).toContain('model-hub');
  }
  expect(read('/en/models/gemini-4').notFound).toBe(true);
  expect(read('/models/nano-banana-3')).toMatchObject({ modelOverview: 'nano-banana-3', modelHub: null });
});

it('localizes generated NB3 navigation URLs and leaves all other model routes alone', () => {
  vi.stubGlobal('localStorage', { getItem: () => 'ja' });
  try {
    expect(workspacePageHref('http://localhost/explore', { modelHub: 'nano-banana-3' })).toBe('/ja/models/nano-banana-3');
    expect(canonical('/model-hub/nano-banana-3?prompt=hello%20world&cook=1#draft')).toBe('/ja/models/nano-banana-3?prompt=hello%20world&cook=1#draft');
    expect(canonical('/?page=model-hub&hub=nano-banana-3')).toBe('/ja/models/nano-banana-3');
    expect(canonical('/fr/models/nano-banana-3')).toBe('/fr/models/nano-banana-3');
    expect(workspacePageHref('http://localhost/explore', { modelHub: 'happywan' })).toBe('/model-hub/happywan');
    expect(workspacePageHref('http://localhost/explore', { modelOverview: 'nano-banana-3' })).toBe('/models/nano-banana-3');
  } finally {
    vi.unstubAllGlobals();
  }
});
