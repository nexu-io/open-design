import { RELOAD_GRACE_MS } from './chunkLoadRecovery';
import type { Locale } from '../i18n/manifest';

// Keep the pre-React entry independent of locale dictionary chunks. The unit
// test checks these emergency labels against the maintained translations.
const failureMessages: Record<Locale, string> = {
  en: "Failed to load · Click to reload",
  "zh-CN": "加载失败 · 点击重新加载",
  "ja": "読み込み失敗 · クリックして再読み込み",
  "ko": "불러오기 실패 · 클릭하여 다시 로드",
  "de": "Laden fehlgeschlagen · Zum Neu laden klicken",
  "fr": "Échec du chargement · Cliquer pour recharger",
  "ru": "Ошибка загрузки · Нажмите для повтора",
  "es": "Error al cargar · Haz clic para recargar",
  "pt-BR": "Falha ao carregar · Clique para recarregar",
  "it": "Caricamento non riuscito · Clicca per ricaricare",
  "tr": "Yüklenemedi · Yeniden yüklemek için tıklayın",
};

/** The first document's loading shell must remain recoverable even if React never loads. */
export function showStartupFailure(
  shell: HTMLElement | null,
  locale: Locale,
  reload = () => window.location.reload(),
  allowRepeat = true,
): void {
  // Do not replace a newer React loading boundary or a mounted application.
  if (!shell?.isConnected || shell.parentElement?.id !== 'root') return;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'motion-loading-label';
  retry.textContent = failureMessages[locale] ?? failureMessages.en;
  retry.addEventListener('click', () => {
    retry.disabled = true;
    try {
      reload();
      if (allowRepeat) setTimeout(() => { retry.disabled = false; }, RELOAD_GRACE_MS);
    } catch { retry.disabled = false; }
  });
  shell.lang = locale;
  shell.setAttribute('role', 'alert');
  // Removing the animation mark also releases its WebGL resources via bootLoading's observer.
  shell.replaceChildren(retry);
}
