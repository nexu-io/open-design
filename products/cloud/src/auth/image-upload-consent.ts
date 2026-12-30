const titles: Record<string, string> = {
  "en": "Upload images to this workspace’s asset library",
  "zh": "上传图片到此工作区的素材库",
  "ja": "このワークスペースの素材ライブラリに画像をアップロード",
  "ko": "이 워크스페이스의 소재 라이브러리에 이미지 업로드",
  "de": "Bilder in die Bibliothek dieses Arbeitsbereichs hochladen",
  "fr": "Importer des images dans la bibliothèque de cet espace de travail",
  "ru": "Загрузка изображений в библиотеку этого рабочего пространства",
  "es": "Subir imágenes a la biblioteca de este espacio de trabajo",
  "pt": "Enviar imagens à biblioteca deste espaço de trabalho",
  "it": "Caricare immagini nella libreria di questo spazio di lavoro",
  "tr": "Bu çalışma alanının kitaplığına görsel yükleme"
};

const notices: Record<string, string> = {
  en: 'Images use workspace storage and are visible to the team by default in team workspaces. Animated WebP is unsupported. GIFs can have up to 120 frames and 64 million total pixels across all frames.',
  zh: '上传的图片会占用工作区存储空间，在团队工作区中默认对团队可见。不支持动态 WebP。GIF 最多 120 帧，所有帧合计不超过 6400 万像素。',
  ja: '画像はストレージ容量を使用し、チームのワークスペースでは既定でチーム全員に公開されます。アニメーション WebP は非対応です。GIF は最大 120 フレーム、全フレーム合計で 6400 万画素までです。',
  ko: '이미지는 저장 공간을 사용하며 팀 워크스페이스에서는 기본적으로 팀원에게 공개됩니다. 움직이는 WebP는 지원하지 않습니다. GIF는 최대 120프레임까지 지원하며 전체 프레임의 픽셀 수 합계는 6400만 개 이하입니다.',
  de: 'Bilder belegen Speicherplatz und sind in Teamarbeitsbereichen standardmäßig für das Team sichtbar. Animiertes WebP wird nicht unterstützt. GIFs dürfen höchstens 120 Einzelbilder und insgesamt 64 Millionen Pixel enthalten.',
  fr: 'Les images occupent de l’espace de stockage et sont visibles par défaut par toute l’équipe dans les espaces partagés. Le WebP animé est incompatible. Les GIF sont limités à 120 images et à 64 millions de pixels au total.',
  ru: 'Изображения занимают место в хранилище и в командных пространствах по умолчанию видны всей команде. Анимированный WebP не поддерживается. В GIF допускается до 120 кадров и до 64 миллионов пикселей суммарно по всем кадрам.',
  es: 'Las imágenes ocupan espacio de almacenamiento y en espacios de equipo son visibles para todo el equipo de forma predeterminada. No se admite WebP animado. Los GIF pueden tener hasta 120 fotogramas y 64 millones de píxeles en total.',
  pt: 'As imagens ocupam espaço de armazenamento e, em espaços de equipe, ficam visíveis para toda a equipe por padrão. WebP animado não é compatível. Os GIFs podem ter até 120 quadros e 64 milhões de pixels no total.',
  it: 'Le immagini occupano spazio di archiviazione e nelle aree di lavoro del team sono visibili per impostazione predefinita a tutto il team. Il formato WebP animato non è supportato. I GIF possono contenere fino a 120 fotogrammi e 64 milioni di pixel in totale.',
  tr: 'Görseller depolama alanı kullanır ve ekip çalışma alanlarında varsayılan olarak tüm ekibe görünür. Animasyonlu WebP desteklenmez. GIF dosyaları en fazla 120 kare ve toplam 64 milyon piksel içerebilir.',
};

export function imageUploadConsent(language = 'zh') {
  const locale = language.split(/[-,;]/, 1)[0].trim().toLowerCase();
  return { title: titles[locale] ?? titles.en, detail: `assets:write · PNG, JPEG, WebP, GIF · ≤ 16 MiB · ${notices[locale] ?? notices.en}` };
}
