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
  en: 'Images use workspace storage and are visible to the team by default in team workspaces.',
  zh: '上传的图片会占用工作区存储空间，在团队工作区中默认对团队可见。',
  ja: '画像はストレージ容量を使用し、チームのワークスペースでは既定でチーム全員に公開されます。',
  ko: '이미지는 저장 공간을 사용하며 팀 워크스페이스에서는 기본적으로 팀원에게 공개됩니다.',
  de: 'Bilder belegen Speicherplatz und sind in Teamarbeitsbereichen standardmäßig für das Team sichtbar.',
  fr: 'Les images occupent de l’espace de stockage et sont visibles par défaut par toute l’équipe dans les espaces partagés.',
  ru: 'Изображения занимают место в хранилище и в командных пространствах по умолчанию видны всей команде.',
  es: 'Las imágenes ocupan espacio de almacenamiento y en espacios de equipo son visibles para todo el equipo de forma predeterminada.',
  pt: 'As imagens ocupam espaço de armazenamento e, em espaços de equipe, ficam visíveis para toda a equipe por padrão.',
  it: 'Le immagini occupano spazio di archiviazione e nelle aree di lavoro del team sono visibili per impostazione predefinita a tutto il team.',
  tr: 'Görseller depolama alanı kullanır ve ekip çalışma alanlarında varsayılan olarak tüm ekibe görünür.',
};

export function imageUploadConsent(language = 'zh') {
  const locale = language.split(/[-,;]/, 1)[0].trim().toLowerCase();
  return { title: titles[locale] ?? titles.en, detail: `assets:write · PNG, JPEG, WebP, GIF · ≤ 16 MiB · ${notices[locale] ?? notices.en}` };
}
