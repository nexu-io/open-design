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

export function imageUploadConsent(language = 'zh') {
  const locale = language.split(/[-,;]/, 1)[0].trim().toLowerCase();
  return { title: titles[locale] ?? titles.en, detail: 'assets:write · PNG, JPEG, WebP, GIF · ≤ 16 MiB' };
}
