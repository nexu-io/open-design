const warnings: Record<string, { title: string; detail: string }> = {
  en: {
    title: 'Unlisted app',
    detail: 'This app is not on our list of known apps. Only continue if you just started this sign-in yourself.',
  },
  zh: {
    title: '未知应用',
    detail: '此应用不在我们已知的应用列表中。仅当你刚刚亲自发起了这次登录时才继续。',
  },
  ja: {
    title: '未登録のアプリ',
    detail: 'このアプリは既知のアプリの一覧にありません。ご自身で今このログインを開始した場合にのみ続行してください。',
  },
  ko: {
    title: '목록에 없는 앱',
    detail: '이 앱은 알려진 앱 목록에 없습니다. 방금 직접 이 로그인을 시작한 경우에만 계속하세요.',
  },
  de: {
    title: 'Unbekannte App',
    detail: 'Diese App steht nicht auf unserer Liste bekannter Apps. Fahre nur fort, wenn du diese Anmeldung gerade selbst gestartet hast.',
  },
  fr: {
    title: 'Application inconnue',
    detail: 'Cette application ne figure pas dans notre liste d’applications connues. Ne continuez que si vous venez de lancer cette connexion vous-même.',
  },
  ru: {
    title: 'Неизвестное приложение',
    detail: 'Этого приложения нет в нашем списке известных приложений. Продолжайте, только если вы сами только что начали этот вход.',
  },
  es: {
    title: 'Aplicación desconocida',
    detail: 'Esta aplicación no está en nuestra lista de aplicaciones conocidas. Continúa solo si acabas de iniciar tú mismo este acceso.',
  },
  pt: {
    title: 'Aplicativo desconhecido',
    detail: 'Este aplicativo não está na nossa lista de aplicativos conhecidos. Continue apenas se você acabou de iniciar este login por conta própria.',
  },
  it: {
    title: 'App sconosciuta',
    detail: 'Questa app non è nel nostro elenco di app conosciute. Continua solo se hai appena avviato tu questo accesso.',
  },
  tr: {
    title: 'Listede olmayan uygulama',
    detail: 'Bu uygulama bilinen uygulamalar listemizde yok. Yalnızca bu oturum açma işlemini az önce kendiniz başlattıysanız devam edin.',
  },
};

export function nativeAppConsentWarning(language = 'zh') {
  const locale = language.split(/[-,;]/, 1)[0].trim().toLowerCase();
  return Object.hasOwn(warnings, locale) ? warnings[locale] : warnings.en;
}
