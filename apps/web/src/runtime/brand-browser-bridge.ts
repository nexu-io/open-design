/** @deprecated Use project-browser-bridge for agent-neutral browser access. */
export {
  BRAND_BROWSER_TAB_ID,
  getProjectBrowser as getBrandBrowser,
  registerProjectBrowser as registerBrandBrowser,
  type ProjectBrowserHandle as BrandBrowserHandle,
  type ProjectBrowserPageSnapshotResult as BrandBrowserPageSnapshotResult,
} from './project-browser-bridge';
