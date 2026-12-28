import { quoteSpecMessage, readQuoteSpec, type QuoteField } from '../../../../../packages/opentv-shared/quote-spec.ts';
import type { Locale } from './locale.ts';

type Formatter = (message: string) => string;

const replaceReference = {
  'zh-CN': '当前参考素材不可用。请更换或移除后重新获取报价。',
  'ja-JP': 'この参照素材は利用できません。差し替えるか削除してから、再度見積もりを取得してください。',
  'ko-KR': '현재 참조 자료를 사용할 수 없습니다. 교체하거나 삭제한 후 견적을 다시 받으세요.',
  'de-DE': 'Das Referenzmaterial ist nicht verfügbar. Ersetzen oder entfernen Sie es und fordern Sie dann ein neues Angebot an.',
  'es-ES': 'El material de referencia no está disponible. Sustitúyelo o elimínalo y solicita un nuevo presupuesto.',
  'fr-FR': 'Le contenu de référence est indisponible. Remplacez-le ou supprimez-le, puis demandez un nouveau devis.',
  'it-IT': 'Il materiale di riferimento non è disponibile. Sostituiscilo o rimuovilo, poi richiedi un nuovo preventivo.',
  'pt-BR': 'O material de referência está indisponível. Substitua ou remova o material e solicite uma nova cotação.',
  'ru-RU': 'Исходные материалы недоступны. Замените или удалите их и заново запросите расчёт стоимости.',
  'tr-TR': 'Referans içeriği kullanılamıyor. İçeriği değiştirin veya kaldırın, ardından yeni bir fiyat teklifi alın.',
};

function translate(locale: keyof typeof replaceReference, [on, off, seconds]: [string, string, string], labels: Record<QuoteField, string>, format: (label: string, options: string) => string): Formatter {
  return message => {
    const { field, options } = readQuoteSpec(message);
    if (field === 'references' && !options.length) return replaceReference[locale];
    const choices = options.map(value => {
      if (field === 'audio') return value === 'On' ? on : off;
      if (field === 'duration') return value.slice(0, -1) + seconds;
      return value;
    });
    const separator = locale === 'zh-CN' || locale === 'ja-JP' ? '、' : field === 'audio' ? ' / ' : ', ';
    return format(labels[field], choices.join(separator));
  };
}

export const quoteSpec: Record<Locale, Formatter> = {
  'en-US': message => {
    const { field, options } = readQuoteSpec(message);
    return quoteSpecMessage(field, options);
  },
  'zh-CN': translate('zh-CN', ['开', '关', ' 秒'], {
    resolution: '清晰度', profile: '图片比例和清晰度组合', quality: '画质档位', audio: '声音设置', ratio: '画面比例',
    duration: '时长', count: '生成数量', references: '参考素材', settings: '生成规格',
  }, (field, choices) => `当前${field}不可用。${choices ? '可选 ' + choices + '。' : ''}请调整后重新获取报价。`),
  'ja-JP': translate('ja-JP', ['オン', 'オフ', '秒'], {
    resolution: '解像度', profile: '画像の比率と解像度の組み合わせ', quality: '画質', audio: '音声設定', ratio: '縦横比',
    duration: '長さ', count: '生成数', references: '参照素材', settings: '生成設定',
  }, (field, choices) => `この${field}は利用できません。${choices ? choices + ' から選択できます。' : ''}設定を変更し、見積もりを再取得してください。`),
  'ko-KR': translate('ko-KR', ['켜기', '끄기', '초'], {
    resolution: '해상도', profile: '이미지 비율 및 해상도 조합', quality: '화질', audio: '오디오 설정', ratio: '화면 비율',
    duration: '길이', count: '생성 수량', references: '참조 자료', settings: '생성 설정',
  }, (field, choices) => `현재 ${field} 항목을 사용할 수 없습니다. ${choices ? choices + ' 중에서 선택할 수 있습니다. ' : ''}설정을 변경하고 견적을 다시 받으세요.`),
  'de-DE': translate('de-DE', ['Ein', 'Aus', ' s'], {
    resolution: 'Auflösung', profile: 'Bildformat', quality: 'Qualität', audio: 'Ton', ratio: 'Seitenverhältnis',
    duration: 'Dauer', count: 'Anzahl der Ausgaben', references: 'Referenzmaterial', settings: 'Generierungseinstellungen',
  }, (field, choices) => `${field} nicht verfügbar. ${choices ? 'Zur Auswahl stehen ' + choices + '. ' : ''}Einstellungen ändern und neues Angebot anfordern.`),
  'es-ES': translate('es-ES', ['Activado', 'Desactivado', ' s'], {
    resolution: 'Resolución', profile: 'Formato de imagen', quality: 'Calidad', audio: 'Audio', ratio: 'Relación de aspecto',
    duration: 'Duración', count: 'Cantidad de resultados', references: 'Material de referencia', settings: 'Configuración de generación',
  }, (field, choices) => `${field} no disponible. ${choices ? 'Puedes elegir entre ' + choices + '. ' : ''}Ajusta la configuración y solicita un nuevo presupuesto.`),
  'fr-FR': translate('fr-FR', ['Activé', 'Désactivé', ' s'], {
    resolution: 'Résolution', profile: 'Format d’image', quality: 'Qualité', audio: 'Audio', ratio: 'Rapport largeur/hauteur',
    duration: 'Durée', count: 'Nombre de résultats', references: 'Contenu de référence', settings: 'Configuration de génération',
  }, (field, choices) => `${field} indisponible. ${choices ? 'Choisissez parmi ' + choices + '. ' : ''}Modifiez les paramètres et demandez un nouveau devis.`),
  'it-IT': translate('it-IT', ['Attivo', 'Disattivo', ' s'], {
    resolution: 'Risoluzione', profile: 'Formato immagine', quality: 'Qualità', audio: 'Audio', ratio: 'Proporzioni',
    duration: 'Durata', count: 'Numero di risultati', references: 'Materiale di riferimento', settings: 'Configurazione di generazione',
  }, (field, choices) => `Opzione non disponibile per «${field}». ${choices ? 'Puoi scegliere tra ' + choices + '. ' : ''}Modifica le impostazioni e richiedi un nuovo preventivo.`),
  'pt-BR': translate('pt-BR', ['Ativado', 'Desativado', ' s'], {
    resolution: 'Resolução', profile: 'Formato da imagem', quality: 'Qualidade', audio: 'Áudio', ratio: 'Proporção',
    duration: 'Duração', count: 'Quantidade de resultados', references: 'Material de referência', settings: 'Configuração de geração',
  }, (field, choices) => `${field} indisponível. ${choices ? 'Escolha entre ' + choices + '. ' : ''}Ajuste as configurações e solicite uma nova cotação.`),
  'ru-RU': translate('ru-RU', ['Вкл.', 'Выкл.', ' с'], {
    resolution: 'Разрешение', profile: 'Формат изображения', quality: 'Качество', audio: 'Звук', ratio: 'Соотношение сторон',
    duration: 'Длительность', count: 'Количество результатов', references: 'Исходные материалы', settings: 'Параметры генерации',
  }, (field, choices) => `Недоступное значение параметра «${field}». ${choices ? 'Можно выбрать ' + choices + '. ' : ''}Измените настройки и заново запросите расчёт стоимости.`),
  'tr-TR': translate('tr-TR', ['Açık', 'Kapalı', ' sn'], {
    resolution: 'Çözünürlük', profile: 'Görüntü biçimi', quality: 'Kalite', audio: 'Ses', ratio: 'En boy oranı',
    duration: 'Süre', count: 'Çıktı sayısı', references: 'Referans içeriği', settings: 'Üretim ayarları',
  }, (field, choices) => `${field} kullanılamıyor. ${choices ? 'Şu seçenekler mevcut — ' + choices + '. ' : ''}Ayarları değiştirip yeni bir fiyat teklifi alın.`),
};
