import { socialImage } from '../../../packages/design-system/metadata.js';
import type { BrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  V2_COOKIE_NAMES,
} from '../../../tracking/v2/enums.ts';
import shareShellCopyCatalog from './share-shell-copy.json' with { type: 'json' };

export type ShareShellCopyLocale = keyof typeof shareShellCopyCatalog;
type ShareShellCopy = (typeof shareShellCopyCatalog)['en'];

/**
 * Unmodified official OpenDesign brand lockup SVG paths from
 * `packages/design-system/opendesign-dark.svg` rendered with `fill="currentColor"`
 * so both Dark (`#f7f8f5`) and Paper Light (`#202020`) themes stay crisp.
 */
const OFFICIAL_OPENDESIGN_LOGO_SVG = `<svg class="od-brand-logo" viewBox="0 0 1705 291" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<g transform="translate(0 22)">
<path d="M1034.01 30.0999C1053.37 30.0999 1070.08 33.7836 1084.13 41.151C1098.35 48.5183 1109.31 59.0553 1117.02 72.7619C1124.9 86.2973 1128.84 102.317 1128.84 120.821C1128.84 139.154 1124.9 155.002 1117.02 168.366C1109.31 181.73 1098.35 192.01 1084.13 199.206C1070.08 206.402 1053.37 210 1034.01 210H969.761V30.0999H1034.01ZM1034.01 184.557C1054.57 184.557 1070.33 178.989 1081.3 167.852C1092.44 156.544 1098 140.867 1098 120.821C1098 100.604 1092.44 84.6696 1081.3 73.0189C1070.33 61.3683 1054.57 55.543 1034.01 55.543H1000.34V184.557H1034.01Z" fill="currentColor"/>
<path d="M1208.79 211.799C1195.94 211.799 1184.63 208.972 1174.86 203.318C1165.27 197.664 1157.73 189.783 1152.25 179.674C1146.94 169.565 1144.28 157.915 1144.28 144.722C1144.28 132.215 1146.94 121.078 1152.25 111.312C1157.56 101.546 1164.93 93.836 1174.35 88.182C1183.77 82.528 1194.48 79.701 1206.47 79.701C1218.64 79.701 1229.35 82.3566 1238.6 87.668C1247.85 92.9793 1255.05 100.432 1260.19 110.027C1265.5 119.45 1268.15 130.416 1268.15 142.923C1268.15 144.979 1268.07 147.206 1267.9 149.605C1267.73 151.832 1267.47 154.231 1267.13 156.801H1175.63C1176.49 162.798 1178.38 168.023 1181.29 172.478C1184.37 176.761 1188.23 180.102 1192.85 182.501C1197.48 184.9 1202.79 186.099 1208.79 186.099C1215.98 186.099 1222.41 184.643 1228.06 181.73C1233.89 178.817 1237.91 174.962 1240.14 170.165L1265.58 178.646C1260.44 188.926 1252.82 197.064 1242.71 203.061C1232.6 208.886 1221.29 211.799 1208.79 211.799ZM1236.54 133.157C1236.37 127.846 1234.92 123.048 1232.17 118.765C1229.43 114.482 1225.83 111.141 1221.38 108.742C1216.93 106.172 1211.96 104.887 1206.47 104.887C1201.68 104.887 1197.14 106.086 1192.85 108.485C1188.57 110.884 1184.89 114.225 1181.8 118.508C1178.89 122.62 1177 127.503 1176.15 133.157H1236.54Z" fill="currentColor"/>
<path d="M1306.72 168.623C1307.92 173.42 1309.98 177.104 1312.89 179.674C1315.97 182.244 1319.32 184.043 1322.91 185.071C1326.51 185.928 1329.94 186.356 1333.19 186.356C1339.88 186.356 1345.1 185.071 1348.87 182.501C1352.81 179.76 1354.78 176.333 1354.78 172.221C1354.78 168.794 1353.5 166.139 1350.93 164.254C1348.36 162.369 1345.02 160.913 1340.9 159.885C1336.96 158.686 1332.85 157.486 1328.57 156.287C1323.94 155.088 1318.97 153.717 1313.66 152.175C1308.52 150.633 1303.64 148.491 1299.01 145.75C1294.39 143.009 1290.62 139.496 1287.7 135.213C1284.79 130.93 1283.34 125.618 1283.34 119.279C1283.34 111.226 1285.56 104.287 1290.02 98.462C1294.47 92.4653 1300.55 87.8393 1308.26 84.584C1315.97 81.3286 1324.63 79.701 1334.22 79.701C1345.7 79.701 1355.64 82.0996 1364.03 86.897C1372.43 91.6943 1378.51 98.719 1382.28 107.971L1356.84 116.195C1355.64 113.796 1353.84 111.74 1351.44 110.027C1349.21 108.314 1346.47 107.114 1343.22 106.429C1340.13 105.572 1336.96 105.144 1333.71 105.144C1328.23 105.144 1323.6 106.258 1319.83 108.485C1316.06 110.712 1314.18 113.882 1314.18 117.994C1314.18 120.05 1314.78 121.849 1315.97 123.391C1317.35 124.933 1319.14 126.218 1321.37 127.246C1323.6 128.103 1326.25 128.959 1329.34 129.816C1332.42 130.501 1335.68 131.358 1339.1 132.386C1344.59 133.928 1349.98 135.641 1355.3 137.526C1360.78 139.239 1365.75 141.467 1370.2 144.208C1374.83 146.949 1378.43 150.547 1381 155.002C1383.74 159.457 1385.28 165.111 1385.62 171.964C1385.62 179.331 1383.48 186.099 1379.2 192.267C1374.91 198.264 1368.75 203.061 1360.69 206.659C1352.81 210.086 1343.39 211.799 1332.42 211.799C1319.74 211.799 1308.86 209.058 1299.78 203.575C1290.7 198.092 1284.54 189.269 1281.28 177.104L1306.72 168.623Z" fill="currentColor"/>
<path d="M1553.28 81.5H1579.49V190.725C1579.49 205.288 1575.9 217.796 1568.7 228.247C1561.5 238.87 1551.14 247.008 1537.6 252.662C1524.07 258.487 1507.79 261.4 1488.77 261.4L1484.4 236.471C1505.99 235.957 1522.36 231.845 1533.49 224.135C1544.8 216.425 1550.45 205.374 1550.45 190.982V190.725H1553.79C1549.85 196.55 1544.11 201.519 1536.58 205.631C1529.21 209.743 1520.38 211.799 1510.1 211.799C1498.8 211.799 1488.77 209.058 1480.04 203.575C1471.3 198.092 1464.44 190.382 1459.48 180.445C1454.68 170.508 1452.28 158.943 1452.28 145.75C1452.28 132.557 1454.68 120.992 1459.48 111.055C1464.44 101.118 1471.3 93.4076 1480.04 87.925C1488.77 82.4423 1498.8 79.701 1510.1 79.701C1516.44 79.701 1522.18 80.5576 1527.32 82.271C1532.64 83.813 1537.26 85.9546 1541.2 88.696C1545.31 91.266 1548.65 94.1786 1551.22 97.434L1553.28 81.5ZM1483.38 145.75C1483.38 157.572 1486.46 167.167 1492.63 174.534C1498.8 181.901 1507.02 185.585 1517.3 185.585C1523.3 185.585 1528.78 184.043 1533.75 180.959C1538.72 177.704 1542.74 173.078 1545.83 167.081C1548.91 161.084 1550.45 153.974 1550.45 145.75C1550.45 137.183 1548.91 129.987 1545.83 124.162C1542.74 118.165 1538.63 113.625 1533.49 110.541C1528.52 107.457 1523.13 105.915 1517.3 105.915C1507.02 105.915 1498.8 109.599 1492.63 116.966C1486.46 124.162 1483.38 133.757 1483.38 145.75Z" fill="currentColor"/>
<path d="M1404.33 81.5H1433.37V210H1404.33V81.5ZM1418.98 61.968C1413.67 61.968 1409.21 60.169 1405.62 56.571C1402.02 52.973 1400.22 48.6896 1400.22 43.721C1400.22 38.4096 1402.02 33.955 1405.62 30.357C1409.21 26.759 1413.67 24.96 1418.98 24.96C1424.12 24.96 1428.49 26.759 1432.09 30.357C1435.68 33.955 1437.48 38.4096 1437.48 43.721C1437.48 48.6896 1435.68 52.973 1432.09 56.571C1428.49 60.169 1424.12 61.968 1418.98 61.968Z" fill="currentColor"/>
<path d="M1593.22 81.5H1619.43L1621.49 94.093C1625.77 89.6383 1630.83 86.126 1636.65 83.556C1642.65 80.986 1649.07 79.701 1655.93 79.701C1666.04 79.701 1674.69 81.8426 1681.88 86.126C1689.25 90.238 1694.91 96.406 1698.85 104.63C1702.79 112.683 1704.76 122.791 1704.76 134.956V210H1675.72V138.811C1675.72 128.017 1673.49 119.879 1669.03 114.396C1664.75 108.913 1658.24 106.172 1649.5 106.172C1640.59 106.172 1633.82 108.999 1629.2 114.653C1624.57 120.136 1622.26 128.274 1622.26 139.068V210H1593.22V81.5Z" fill="currentColor"/>
<path d="M441.001 211.498C428.322 211.498 416.414 209.271 405.278 204.816C394.141 200.361 384.375 194.108 375.98 186.055C367.756 177.831 361.245 168.151 356.448 157.014C351.822 145.706 349.509 133.284 349.509 119.749C349.509 106.385 351.822 94.1347 356.448 82.998C361.245 71.69 367.756 61.924 375.98 53.7C384.375 45.476 394.141 39.1367 405.278 34.682C416.414 30.2273 428.322 28 441.001 28C453.679 28 465.501 30.2273 476.467 34.682C487.603 39.1367 497.284 45.476 505.508 53.7C513.903 61.924 520.414 71.69 525.04 82.998C529.837 94.1347 532.236 106.385 532.236 119.749C532.236 133.284 529.837 145.706 525.04 157.014C520.414 168.151 513.903 177.831 505.508 186.055C497.284 194.108 487.603 200.361 476.467 204.816C465.501 209.271 453.679 211.498 441.001 211.498ZM441.001 185.541C452.651 185.541 463.017 182.885 472.098 177.574C481.178 172.091 488.289 164.467 493.429 154.701C498.569 144.764 501.139 133.113 501.139 119.749C501.139 106.214 498.569 94.563 493.429 84.797C488.289 75.031 481.178 67.4923 472.098 62.181C463.017 56.6983 452.651 53.957 441.001 53.957C429.35 53.957 418.984 56.6983 409.904 62.181C400.823 67.4923 393.627 75.031 388.316 84.797C383.176 94.563 380.606 106.214 380.606 119.749C380.606 133.113 383.176 144.764 388.316 154.701C393.627 164.467 400.823 172.091 409.904 177.574C418.984 182.885 429.35 185.541 441.001 185.541Z" fill="currentColor"/>
<path d="M754.787 211.498C741.937 211.498 730.629 208.671 720.863 203.017C711.268 197.363 703.729 189.482 698.247 179.373C692.935 169.264 690.28 157.614 690.28 144.421C690.28 131.914 692.935 120.777 698.247 111.011C703.558 101.245 710.925 93.535 720.349 87.881C729.772 82.227 740.48 79.4 752.474 79.4C764.638 79.4 775.347 82.0557 784.599 87.367C793.851 92.6783 801.047 100.131 806.187 109.726C811.498 119.149 814.154 130.115 814.154 142.622C814.154 144.678 814.068 146.905 813.897 149.304C813.725 151.531 813.469 153.93 813.126 156.5H721.634C722.49 162.497 724.375 167.722 727.288 172.177C730.372 176.46 734.227 179.801 738.853 182.2C743.479 184.599 748.79 185.798 754.787 185.798C761.983 185.798 768.408 184.342 774.062 181.429C779.887 178.516 783.913 174.661 786.141 169.864L811.584 178.345C806.444 188.625 798.819 196.763 788.711 202.76C778.602 208.585 767.294 211.498 754.787 211.498ZM782.543 132.856C782.371 127.545 780.915 122.747 778.174 118.464C775.432 114.181 771.835 110.84 767.38 108.441C762.925 105.871 757.956 104.586 752.474 104.586C747.676 104.586 743.136 105.785 738.853 108.184C734.569 110.583 730.886 113.924 727.802 118.207C724.889 122.319 723.004 127.202 722.148 132.856H782.543Z" fill="currentColor"/>
<path d="M828.219 81.199H854.433L856.489 93.792C860.772 89.3373 865.826 85.825 871.652 83.255C877.648 80.685 884.073 79.4 890.927 79.4C901.035 79.4 909.688 81.5417 916.884 85.825C924.251 89.937 929.905 96.105 933.846 104.329C937.786 112.382 939.757 122.49 939.757 134.655V209.699H910.716V138.51C910.716 127.716 908.488 119.578 904.034 114.095C899.75 108.612 893.24 105.871 884.502 105.871C875.592 105.871 868.825 108.698 864.199 114.352C859.573 119.835 857.26 127.973 857.26 138.767V209.699H828.219V81.199Z" fill="currentColor"/>
<path d="M573.919 190.681L577.26 189.91V261.099H548.219V81.199H574.433L576.489 97.133C580.772 92.1643 586.34 87.9667 593.194 84.54C600.047 81.1133 608.357 79.4 618.123 79.4C629.259 79.4 639.111 82.1413 647.678 87.624C656.416 93.1067 663.183 100.817 667.981 110.754C672.949 120.52 675.434 132.085 675.434 145.449C675.434 158.642 672.949 170.207 667.981 180.144C663.183 190.081 656.501 197.791 647.935 203.274C639.368 208.757 629.431 211.498 618.123 211.498C607.843 211.498 598.933 209.528 591.395 205.587C583.856 201.475 578.031 196.506 573.919 190.681ZM644.337 145.449C644.337 133.627 641.167 124.032 634.828 116.665C628.66 109.298 620.693 105.614 610.927 105.614C604.759 105.614 599.105 107.156 593.965 110.24C588.996 113.324 584.97 117.779 581.886 123.604C578.802 129.429 577.26 136.711 577.26 145.449C577.26 154.016 578.802 161.297 581.886 167.294C584.97 173.119 588.996 177.574 593.965 180.658C599.105 183.742 604.759 185.284 610.927 185.284C620.693 185.284 628.66 181.6 634.828 174.233C641.167 166.866 644.337 157.271 644.337 145.449Z" fill="currentColor"/>
</g>
<path d="M145.5 0C225.857 0 291 65.1426 291 145.5C291 225.857 225.857 291 145.5 291H19.3581C8.64385 291 0.000681982 282.358 0.000616442 271.644C0.000417939 239.193 1.50624e-09 174.523 0 145.5C0 65.1426 65.1426 5.2069e-06 145.5 0ZM145.501 29.1004C81.2147 29.1004 29.1004 81.2147 29.1004 145.501C29.1005 209.786 81.2147 261.9 145.501 261.9C209.786 261.9 261.9 209.786 261.9 145.501C261.9 81.2147 209.786 29.1004 145.501 29.1004Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>
<path d="M137.934 215.04L94.3119 100.247C92.9002 96.5317 96.5286 92.8895 100.219 94.3172L215.067 138.749C219.793 140.578 218.491 147.633 213.427 147.633H146.769V213.4C146.769 218.499 139.744 219.804 137.934 215.04Z" fill="currentColor"/>
</svg>`;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function copyForLocale(locale: ShareShellCopyLocale): ShareShellCopy {
  return shareShellCopyCatalog[locale] ?? shareShellCopyCatalog.en;
}

export interface GameShareShellRenderParams {
  slug: string;
  workId: string | null;
  title: string;
  status: 'active' | 'revoked';
  embedUrl: string | null;
  shareUrl: string;
  coverUrl: string | null;
  isOwnerView: boolean;
  locale: ShareShellCopyLocale;
  initialTheme: 'dark' | 'paper' | null;
  nonce: string;
  brandHref: string;
  makeHref: string;
  trackingUrl: string;
  trackingConfig: BrowserTrackingRuntimeConfig | null;
  faviconAssetBase: string;
}

export function buildGameShareShellHtml(params: GameShareShellRenderParams): string {
  const {
    slug,
    workId,
    title,
    status,
    embedUrl,
    shareUrl,
    coverUrl,
    isOwnerView,
    locale,
    initialTheme,
    nonce,
    brandHref,
    makeHref,
    trackingUrl,
    trackingConfig,
    faviconAssetBase,
  } = params;
  const active = status === 'active' && Boolean(embedUrl);
  const copy = copyForLocale(locale);
  const safeTitle = title.trim() || copy.defaultTitle;
  const pageTitle = active ? `${safeTitle} · OpenDesign` : copy.revokedPageTitle;
  const ogDescription = active
    ? copy.activeOgDesc.replace('{title}', safeTitle)
    : copy.revokedOgDesc;
  const ogImage = coverUrl && /^https?:\/\//i.test(coverUrl) ? coverUrl : socialImage.url;
  const themeAttr = initialTheme === 'paper' ? 'paper' : 'dark';
  const faviconPrefix = faviconAssetBase.replace(/\/$/, '');

  const clientConfig = {
    slug,
    workId,
    active,
    isOwnerView,
    shareUrl,
    brandHref,
    makeHref,
    trackingUrl,
    trackingEnabled: Boolean(trackingConfig?.enabled && trackingConfig?.protocol === 'v2'),
    appVersion: trackingConfig?.appVersion || '0.0.1',
    appCommit: trackingConfig?.appCommit || '0000000',
    copiedText: copy.copiedText,
    copyFailedText: copy.copyFailedText,
    title: safeTitle,
    initialTheme,
    cookieNames: V2_COOKIE_NAMES,
    product: TRACKING_V2_PRODUCT,
    schemaVersion: TRACKING_V2_SCHEMA_VERSION,
  };

  return `<!doctype html>
<html lang="${escapeHtml(locale)}" data-theme="${themeAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(ogDescription)}" />
  <meta name="color-scheme" content="dark light" />
  <meta name="robots" content="${active ? 'index, follow' : 'noindex, nofollow'}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="OpenDesign" />
  <meta property="og:title" content="${escapeHtml(pageTitle)}" />
  <meta property="og:description" content="${escapeHtml(ogDescription)}" />
  <meta property="og:url" content="${escapeHtml(shareUrl)}" />
  <meta property="og:image" content="${escapeHtml(ogImage)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
  <link rel="icon" type="image/png" sizes="32x32" href="${escapeHtml(faviconPrefix)}/brand/favicon-32.png" />
  <link rel="icon" type="image/svg+xml" sizes="any" href="${escapeHtml(faviconPrefix)}/brand/favicon.svg?v=2" />
  <link rel="apple-touch-icon" sizes="180x180" href="${escapeHtml(faviconPrefix)}/brand/apple-touch-icon.png" />
  <style nonce="${nonce}">
    /* Exact semantic palette from packages/design-system/tokens.css (Dark & Paper Light) */
    :root,
    html[data-theme="dark"] {
      --motion-font-sans: "Albert Sans", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      --motion-font-serif: "DM Serif Text", Georgia, "Songti SC", serif;
      --motion-shell: #0c0d0e;
      --motion-workspace: #141516;
      --motion-panel: #202123;
      --motion-border-subtle: #343638;
      --motion-border: #484b4d;
      --motion-strong: #f7f8f5;
      --motion-text: #e6e8e4;
      --motion-muted: #c0c4bd;
      --motion-action: #f7f7f7;
      --motion-on-action: #121212;
      --motion-shadow-sm: 0 2px 10px rgba(0, 0, 0, 0.28);
      --pill-bg: rgba(255, 255, 255, 0.06);
      --pill-hover: rgba(255, 255, 255, 0.11);
      --cta-bg: #81fc58;
      --cta-hover: #96fd73;
      --cta-ink: #121d0e;
    }
    html[data-theme="paper"] {
      --motion-shell: #f4f4f4;
      --motion-workspace: #ffffff;
      --motion-panel: #fafafa;
      --motion-border-subtle: #eaeaea;
      --motion-border: #dbdbdb;
      --motion-strong: #202020;
      --motion-text: #494949;
      --motion-muted: #5c5c5c;
      --motion-action: #121212;
      --motion-on-action: #ffffff;
      --motion-shadow-sm: 0 2px 10px rgba(15, 20, 15, 0.08);
      --pill-bg: rgba(18, 18, 18, 0.05);
      --pill-hover: rgba(18, 18, 18, 0.09);
      --cta-bg: #121212;
      --cta-hover: #2d2d2d;
      --cta-ink: #ffffff;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      height: 100dvh;
      overflow: hidden;
      font-family: var(--motion-font-sans);
      background: var(--motion-shell);
      color: var(--motion-text);
      -webkit-font-smoothing: antialiased;
    }
    .od-shell {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      position: relative;
      background: var(--motion-workspace);
      overflow: hidden;
    }
    .od-share-bar {
      flex: 0 0 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 0 14px;
      background: var(--motion-shell);
      border-bottom: 1px solid var(--motion-border-subtle);
      z-index: 15;
      transition: margin-top 180ms ease, opacity 160ms ease;
    }
    .od-shell.is-fullscreen .od-share-bar {
      margin-top: -44px;
      opacity: 0;
      pointer-events: none;
    }
    .bar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .od-brand {
      display: inline-flex;
      align-items: center;
      text-decoration: none;
      color: var(--motion-strong);
      padding: 4px 6px;
      border-radius: 8px;
      flex-shrink: 0;
      transition: background 140ms ease;
    }
    .od-brand:hover { background: var(--pill-hover); }
    .od-brand-logo { display: block; height: 18px; width: auto; flex-shrink: 0; }
    .bar-sep {
      width: 1px;
      height: 14px;
      background: var(--motion-border-subtle);
      flex-shrink: 0;
    }
    .game-title {
      font-size: 13px;
      font-weight: 500;
      color: var(--motion-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .bar-right {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .od-btn {
      appearance: none;
      border: 1px solid transparent;
      border-radius: 999px;
      height: 28px;
      padding: 0 12px;
      font-family: var(--motion-font-sans);
      font-size: 12px;
      font-weight: 500;
      text-decoration: none;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      white-space: nowrap;
      transition: background 140ms ease, border-color 140ms ease, transform 100ms ease;
    }
    .od-btn:active { transform: scale(0.97); }
    .od-btn-ghost {
      background: var(--pill-bg);
      border-color: var(--motion-border-subtle);
      color: var(--motion-text);
    }
    .od-btn-ghost:hover {
      background: var(--pill-hover);
      border-color: var(--motion-border);
      color: var(--motion-strong);
    }
    .od-btn-icon { width: 28px; padding: 0; }
    .od-btn-cta {
      background: var(--cta-bg);
      color: var(--cta-ink);
      font-weight: 600;
    }
    .od-btn-cta:hover { background: var(--cta-hover); }
    .fs-exit {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 25;
      display: none;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      background: var(--motion-panel);
      border: 1px solid var(--motion-border);
      color: var(--motion-strong);
      font-family: var(--motion-font-sans);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: var(--motion-shadow-sm);
    }
    .od-shell.is-fullscreen .fs-exit { display: inline-flex; }
    .od-stage {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      position: relative;
      display: flex;
      background: var(--motion-workspace);
    }
    .od-game-frame {
      border: 0;
      width: 100%;
      height: 100%;
      display: block;
      background: var(--motion-workspace);
    }
    .od-loading {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--motion-workspace);
      color: var(--motion-muted);
      font-size: 13px;
      pointer-events: none;
      transition: opacity 180ms ease;
    }
    .od-loading.is-hidden { opacity: 0; }
    .od-revoked {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 28px;
      text-align: center;
      gap: 12px;
      background: var(--motion-workspace);
    }
    .od-revoked-title {
      font-family: var(--motion-font-serif);
      font-size: 26px;
      line-height: 1.3;
      color: var(--motion-strong);
      margin: 0;
    }
    .od-revoked-desc {
      font-size: 13px;
      line-height: 1.65;
      color: var(--motion-muted);
      max-width: 360px;
      margin: 0 0 6px;
    }
    .od-revoked-cta { height: 34px; padding: 0 18px; font-size: 13px; }
    .od-toast {
      position: fixed;
      left: 50%;
      bottom: 22px;
      transform: translateX(-50%) translateY(14px);
      background: var(--motion-action);
      color: var(--motion-on-action);
      padding: 8px 16px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      opacity: 0;
      pointer-events: none;
      transition: opacity 160ms ease, transform 160ms ease;
      z-index: 60;
      white-space: nowrap;
    }
    .od-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    @media (max-width: 640px) {
      .od-share-bar { padding: 0 10px; gap: 6px; }
      .bar-sep, .game-title, .hide-mobile { display: none; }
      .od-brand-logo { height: 16px; }
      .od-btn-cta { padding: 0 10px; font-size: 12px; height: 27px; }
      .od-btn-icon { width: 27px; height: 27px; }
    }
  </style>
</head>
<body>
  <div class="od-shell" id="od-shell">
    <header class="od-share-bar">
      <div class="bar-left">
        <a class="od-brand" id="od-brand-link" href="${escapeHtml(brandHref)}" title="${escapeHtml(copy.brandTitle)}" aria-label="OpenDesign">${OFFICIAL_OPENDESIGN_LOGO_SVG}</a>
        ${active ? `<span class="bar-sep" aria-hidden="true"></span><span class="game-title" title="${escapeHtml(safeTitle)}">${escapeHtml(safeTitle)}</span>` : ''}
      </div>
      <div class="bar-right">
        ${active ? `<button type="button" class="od-btn od-btn-ghost od-btn-icon" id="od-share-btn" title="${escapeHtml(copy.shareLabel)}" aria-label="${escapeHtml(copy.shareLabel)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
        </button>
        <button type="button" class="od-btn od-btn-ghost od-btn-icon hide-mobile" id="od-fs-btn" title="${escapeHtml(copy.fullscreenLabel)}" aria-label="${escapeHtml(copy.fullscreenLabel)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </button>` : ''}
        <a class="od-btn od-btn-cta" id="od-make-btn" href="${escapeHtml(makeHref)}">${escapeHtml(copy.ctaLabel)}</a>
      </div>
    </header>
    ${active ? `<button type="button" class="fs-exit" id="od-fs-exit">${escapeHtml(copy.exitFullscreenLabel)}</button>` : ''}
    <main class="od-stage">
      ${active && embedUrl
        ? `<div class="od-loading" id="od-loading">${escapeHtml(copy.loadingText)}</div>
      <iframe class="od-game-frame" id="od-game-frame" src="${escapeHtml(embedUrl)}" title="${escapeHtml(safeTitle)}" sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; pointer-lock; autoplay" referrerpolicy="no-referrer"></iframe>`
        : `<section class="od-revoked" role="status">
        <h1 class="od-revoked-title">${escapeHtml(copy.revokedHeading)}</h1>
        <p class="od-revoked-desc">${escapeHtml(copy.revokedDesc)}</p>
        <a class="od-btn od-btn-cta od-revoked-cta" id="od-revoked-make-btn" href="${escapeHtml(makeHref)}">${escapeHtml(copy.ctaLabel)}</a>
      </section>`}
    </main>
  </div>
  <div class="od-toast" id="od-toast" role="status" aria-live="polite"></div>
  <script nonce="${nonce}">(function(){
    var C=${escapeInlineJson(clientConfig)};
    try{
      if(!C.initialTheme){
        var saved=null;
        try{saved=localStorage.getItem('od-theme');}catch(_){}
        if(saved==='paper'||saved==='light'){document.documentElement.setAttribute('data-theme','paper');}
        else if(saved==='dark'){document.documentElement.setAttribute('data-theme','dark');}
        else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches){document.documentElement.setAttribute('data-theme','paper');}
      }
    }catch(_){}
    var uuid=function(){
      try{if(crypto&&crypto.randomUUID)return crypto.randomUUID();}catch(_){}
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(ch){var r=Math.random()*16|0;return(ch==='x'?r:(r&3|8)).toString(16);});
    };
    var readCookie=function(name){
      try{
        var prefix=name+'=';
        var parts=document.cookie.split(';');
        for(var i=0;i<parts.length;i++){
          var p=parts[i].trim();
          if(p.indexOf(prefix)===0)return decodeURIComponent(p.slice(prefix.length));
        }
      }catch(_){}
      return '';
    };
    var writeCookie=function(name,val,maxAge){
      try{
        var host=location.hostname||'';
        var dom=/(^|\\.)open-design\\.ai$/i.test(host)?'; Domain=open-design.ai':'';
        var sec=location.protocol==='https:'?'; Secure':'';
        document.cookie=name+'='+encodeURIComponent(val)+'; Path=/; Max-Age='+maxAge+'; SameSite=Lax'+dom+sec;
      }catch(_){}
    };
    var getDeviceId=function(){
      var existing=readCookie(C.cookieNames.deviceId);
      if(existing)return existing;
      existing=uuid();
      writeCookie(C.cookieNames.deviceId,existing,31536000);
      return existing;
    };
    var getVisitId=function(){
      var now=Date.now();
      var dt=new Date(now);
      var day=dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0');
      try{
        var id=sessionStorage.getItem('od_v2_visit_id')||'';
        var ts=Number(sessionStorage.getItem('od_v2_visit_ts')||'0');
        var d=sessionStorage.getItem('od_v2_visit_day')||'';
        if(!id||d!==day||!ts||(now-ts)>1800000){id=uuid();}
        sessionStorage.setItem('od_v2_visit_id',id);
        sessionStorage.setItem('od_v2_visit_ts',String(now));
        sessionStorage.setItem('od_v2_visit_day',day);
        return id;
      }catch(_){return uuid();}
    };
    var refKind=function(){
      var r=document.referrer||'';
      if(!r)return 'direct';
      var l=r.toLowerCase();
      if(l.indexOf('open-design.ai')>=0)return 'internal';
      if(l.indexOf('weixin')>=0||l.indexOf('wechat')>=0)return 'wechat';
      if(l.indexOf('twitter.com')>=0||l.indexOf('x.com')>=0||l.indexOf('t.co')>=0)return 'x';
      if(l.indexOf('discord')>=0)return 'discord';
      if(l.indexOf('reddit.com')>=0)return 'reddit';
      if(l.indexOf('google.')>=0||l.indexOf('bing.')>=0||l.indexOf('baidu.')>=0)return 'search';
      return 'other';
    };
    var qs=new URLSearchParams(location.search||'');
    var utm={};
    ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k){
      var v=qs.get(k);if(v)utm[k]=v.slice(0,128);
    });
    var dnt=Boolean(navigator&&(navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true));
    var canTrack=!dnt&&Boolean(C.trackingEnabled);
    var devId=canTrack?getDeviceId():uuid();
    var visId=canTrack?getVisitId():uuid();
    var entryId=uuid();
    var loadId=uuid();
    var t0=Date.now();
    var settled=false;
    if(canTrack&&C.active){
      var nowIso=new Date().toISOString();
      var touchPayload=Object.assign({ref_share_id:C.slug,at:nowIso},C.workId?{ref_work_id:C.workId}:{},utm);
      if(!readCookie(C.cookieNames.firstTouch)){
        writeCookie(C.cookieNames.firstTouch,JSON.stringify(Object.assign({referrer_kind:refKind()},touchPayload)),2592000);
      }
      writeCookie(C.cookieNames.lastTouch,JSON.stringify(Object.assign({ref_share_id:C.slug,at:nowIso},C.workId?{ref_work_id:C.workId}:{})),2592000);
    }
    var withEntry=function(href){
      try{
        var u=new URL(href,location.origin);
        u.searchParams.set('entry_id',entryId);
        return u.toString();
      }catch(_){return href;}
    };
    ['od-brand-link','od-make-btn','od-revoked-make-btn'].forEach(function(id){
      var el=document.getElementById(id);
      if(el&&el.getAttribute('href'))el.setAttribute('href',withEntry(el.getAttribute('href')));
    });
    var send=function(name,props,traceId){
      if(dnt||!C.trackingEnabled)return;
      var locale=(navigator&&navigator.language)?String(navigator.language).slice(0,32):null;
      var tz=null;try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||null;}catch(_){}
      var utcOff=-new Date().getTimezoneOffset();
      var pkt={
        event_id:uuid(),
        event_name:name,
        schema_version:C.schemaVersion,
        occurred_at:new Date().toISOString(),
        emitter:'client',
        product:C.product,
        surface:'cloud_web',
        app_version:C.appVersion,
        app_commit:C.appCommit,
        studio:'game',
        work_type:'game',
        device_id:devId,
        visit_id:visId,
        locale:locale,
        timezone:tz,
        utc_offset_minutes:isFinite(utcOff)?utcOff:null,
        properties:props
      };
      if(traceId)pkt.trace_id=traceId;
      try{
        fetch(C.trackingUrl,{
          method:'POST',
          credentials:'same-origin',
          keepalive:true,
          headers:{'content-type':'application/json'},
          body:JSON.stringify({device_id:devId,events:[pkt]})
        }).catch(function(){});
      }catch(_){}
    };
    var baseShareProps=Object.assign({page:'share',share_id:C.slug,is_owner_view:C.isOwnerView},C.workId?{work_id:C.workId}:{});
    if(C.workId){
      send('page_viewed',Object.assign({},baseShareProps,{referrer_kind:refKind(),load_ms:typeof performance!=='undefined'?Math.max(0,Math.round(performance.now())):0},utm));
    }
    if(C.active){
      send('element_viewed',Object.assign({page:'share',area:'share_page',element:'make_one_like_this',share_id:C.slug,hook_id:'share_remix',entry_id:entryId},C.workId?{work_id:C.workId}:{}));
    }
    var finishLoad=function(outcome,code,cat){
      if(!C.active||!C.workId||settled)return;
      settled=true;
      var loading=document.getElementById('od-loading');
      if(loading)loading.classList.add('is-hidden');
      var p={load_id:loadId,work_id:C.workId,load_scene:'share_page',share_id:C.slug,is_owner_view:C.isOwnerView,outcome:outcome,duration_ms:Math.max(0,Date.now()-t0)};
      if(code)p.failure_code=code;
      if(cat)p.failure_category=cat;
      send('work_load_finished',p,loadId);
    };
    var frame=document.getElementById('od-game-frame');
    if(frame){
      frame.addEventListener('load',function(){finishLoad('success');},{once:true});
      frame.addEventListener('error',function(){finishLoad('failure','network_error','infra');},{once:true});
      window.addEventListener('pagehide',function(){finishLoad('cancelled');},{once:true});
    }
    var toastTimer=null;
    var showToast=function(msg){
      var el=document.getElementById('od-toast');
      if(!el)return;
      el.textContent=msg;
      el.classList.add('show');
      if(toastTimer)clearTimeout(toastTimer);
      toastTimer=setTimeout(function(){el.classList.remove('show');},1800);
    };
    var clickProps=function(element,extra){
      return Object.assign({page:'share',area:'share_page',element:element,share_id:C.slug},C.workId?{work_id:C.workId}:{},extra||{});
    };
    var makeBtn=document.getElementById('od-make-btn');
    if(makeBtn)makeBtn.addEventListener('click',function(){send('element_clicked',clickProps('make_one_like_this',{nav_target:'studio',hook_id:'share_remix',entry_id:entryId}));});
    var revMakeBtn=document.getElementById('od-revoked-make-btn');
    if(revMakeBtn)revMakeBtn.addEventListener('click',function(){send('element_clicked',clickProps('make_one_like_this',{nav_target:'studio',hook_id:'share_remix',entry_id:entryId}));});
    var brandBtn=document.getElementById('od-brand-link');
    if(brandBtn)brandBtn.addEventListener('click',function(){send('element_clicked',clickProps('brand_logo',{nav_target:'explore',hook_id:'share_remix',entry_id:entryId}));});
    var shareBtn=document.getElementById('od-share-btn');
    if(shareBtn)shareBtn.addEventListener('click',function(){
      send('element_clicked',clickProps('share'));
      var url=location.href||C.shareUrl;
      if(navigator.share&&/mobile|android|iphone|ipad/i.test(navigator.userAgent||'')){
        navigator.share({title:C.title,url:url}).catch(function(){});
        return;
      }
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(url).then(function(){showToast(C.copiedText);}).catch(function(){showToast(C.copyFailedText);});
      }else{
        showToast(C.copyFailedText);
      }
    });
    var shell=document.getElementById('od-shell');
    var fsBtn=document.getElementById('od-fs-btn');
    var fsExit=document.getElementById('od-fs-exit');
    if(fsBtn&&shell)fsBtn.addEventListener('click',function(){
      shell.classList.add('is-fullscreen');
      send('element_clicked',clickProps('fullscreen_toggle',{option_value:'on'}));
    });
    if(fsExit&&shell)fsExit.addEventListener('click',function(){
      shell.classList.remove('is-fullscreen');
      send('element_clicked',clickProps('fullscreen_toggle',{option_value:'off'}));
    });
  })();</script>
</body>
</html>`;
}
