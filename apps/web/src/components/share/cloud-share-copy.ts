import type { Locale } from '../../i18n/types';

type Labels = [
  publish: string, update: string, reset: string, stop: string, resume: string, replace: string,
  revision: string, generation: string, restricted: string, paused: string,
];

const labels: Record<Locale, Labels> = {
  en: ['Publish', 'Update shared version', 'Reset link', 'Pause sharing', 'Resume sharing', 'Get a new link',
    'Version', 'Generation', 'Only project editors and owners can publish.', 'Sharing is paused. Link reserved.'],
  'zh-CN': ['发布', '更新分享版本', '重置链接', '暂停分享', '恢复分享', '更换新链接',
    '版本', '发布次数', '仅项目编辑者和所有者可发布。', '分享已暂停，链接已保留。'],
  'zh-TW': ['發布', '更新分享版本', '重設連結', '暫停分享', '恢復分享', '更換新連結',
    '版本', '發布次數', '僅專案編輯者和擁有者可發布。', '分享已暫停，連結已保留。'],
  id: ['Terbitkan', 'Perbarui versi bersama', 'Atur ulang tautan', 'Jeda berbagi', 'Lanjutkan berbagi', 'Buat tautan baru',
    'Revisi cuplikan', 'Generasi', 'Hanya editor dan pemilik proyek yang dapat menerbitkan.', 'Berbagi dijeda. Tautan tetap tersedia untuk digunakan kembali.'],
  de: ['Veröffentlichen', 'Geteilte Version aktualisieren', 'Link zurücksetzen', 'Freigabe pausieren', 'Freigabe fortsetzen', 'Neuen Link erstellen',
    'Snapshot-Revision', 'Generation', 'Nur Projektbearbeiter und -inhaber können veröffentlichen.', 'Freigabe pausiert. Link bleibt reserviert.'],
  'pt-BR': ['Publicar', 'Atualizar versão compartilhada', 'Redefinir link', 'Pausar compartilhamento', 'Retomar compartilhamento', 'Gerar novo link',
    'Revisão do instantâneo', 'Geração', 'Somente editores e proprietários do projeto podem publicar.', 'Compartilhamento pausado. Link reservado.'],
  'es-ES': ['Publicar', 'Actualizar versión compartida', 'Restablecer enlace', 'Pausar uso compartido', 'Volver a compartir', 'Crear otro enlace',
    'Revisión de la captura', 'Generación', 'Solo los editores y propietarios del proyecto pueden publicar.', 'Uso compartido en pausa. Enlace reservado.'],
  ru: ['Опубликовать', 'Обновить общую версию', 'Сбросить ссылку', 'Приостановить доступ', 'Возобновить доступ', 'Создать новую ссылку',
    'Редакция снимка', 'Поколение', 'Публиковать могут только редакторы и владельцы проекта.', 'Доступ приостановлен. Ссылка сохранена.'],
  fa: ['انتشار', 'به‌روزرسانی نسخهٔ مشترک', 'بازنشانی پیوند', 'توقف اشتراک‌گذاری', 'ادامهٔ اشتراک‌گذاری', 'ایجاد پیوند جدید',
    'بازبینی تصویر لحظه‌ای', 'نسل', 'فقط ویرایشگران و مالکان پروژه می‌توانند منتشر کنند.', 'اشتراک‌گذاری متوقف است. پیوند محفوظ است.'],
  ar: ['نشر', 'تحديث النسخة المشتركة', 'إعادة ضبط الرابط', 'إيقاف المشاركة مؤقتًا', 'استئناف المشاركة', 'إنشاء رابط جديد',
    'مراجعة اللقطة', 'الجيل', 'يمكن لمحرري المشروع ومالكيه فقط النشر.', 'المشاركة متوقفة مؤقتًا. الرابط محفوظ.'],
  ja: ['公開', '共有バージョンを更新', 'リンクをリセット', '共有を一時停止', '共有を再開', '新しいリンクに変更',
    'スナップショットのリビジョン', '世代', '公開できるのはプロジェクトの編集者と所有者のみです。', '共有を一時停止中。リンクは保持されます。'],
  ko: ['게시', '공유 버전 업데이트', '링크 재설정', '공유 일시 중지', '공유 재개', '새 링크 만들기',
    '스냅샷 리비전', '세대', '프로젝트 편집자와 소유자만 게시할 수 있습니다.', '공유 일시 중지됨. 링크는 유지됩니다.'],
  pl: ['Opublikuj', 'Zaktualizuj udostępnioną wersję', 'Zresetuj link', 'Wstrzymaj udostępnianie', 'Wznów udostępnianie', 'Utwórz nowy link',
    'Wersja migawki', 'Generacja', 'Tylko redaktorzy i właściciele projektu mogą publikować.', 'Udostępnianie wstrzymane. Link zachowany.'],
  hu: ['Közzététel', 'Megosztott verzió frissítése', 'Hivatkozás visszaállítása', 'Megosztás szüneteltetése', 'Megosztás folytatása', 'Új hivatkozás létrehozása',
    'Pillanatkép verziója', 'Generáció', 'Csak a projekt szerkesztői és tulajdonosai tehetnek közzé.', 'Megosztás szüneteltetve. A hivatkozás megmarad.'],
  fr: ['Publier', 'Actualiser la version partagée', 'Réinitialiser le lien', 'Suspendre le partage', 'Reprendre le partage', 'Créer un nouveau lien',
    'Révision de l’instantané', 'Génération', 'Seuls les éditeurs et propriétaires du projet peuvent publier.', 'Partage suspendu. Lien réservé.'],
  uk: ['Опублікувати', 'Оновити спільну версію', 'Скинути посилання', 'Призупинити доступ', 'Відновити доступ', 'Створити нове посилання',
    'Редакція знімка', 'Покоління', 'Публікувати можуть лише редактори та власники проєкту.', 'Спільний доступ призупинено. Посилання збережено.'],
  tr: ['Yayımla', 'Paylaşılan sürümü güncelle', 'Bağlantıyı sıfırla', 'Paylaşımı duraklat', 'Paylaşımı sürdür', 'Yeni bağlantı oluştur',
    'Anlık görüntü revizyonu', 'Nesil', 'Yalnızca proje editörleri ve sahipleri yayımlayabilir.', 'Paylaşım duraklatıldı. Bağlantı saklı.'],
  th: ['เผยแพร่', 'อัปเดตเวอร์ชันที่แชร์', 'รีเซ็ตลิงก์', 'หยุดแชร์ชั่วคราว', 'แชร์ต่อ', 'สร้างลิงก์ใหม่',
    'รุ่นของสแนปช็อต', 'รุ่นการเผยแพร่', 'เฉพาะผู้แก้ไขและเจ้าของโปรเจกต์เท่านั้นที่เผยแพร่ได้', 'หยุดแชร์ชั่วคราว เก็บลิงก์ไว้แล้ว'],
  it: ['Pubblica', 'Aggiorna versione condivisa', 'Reimposta link', 'Sospendi condivisione', 'Riprendi condivisione', 'Crea nuovo link',
    'Revisione istantanea', 'Generazione', 'Solo gli editor e i proprietari del progetto possono pubblicare.', 'Condivisione sospesa. Link riservato.'],
};

export function cloudShareCopy(locale: Locale) {
  const [publish, update, reset, stop, resume, replace, revision, generation, restricted, paused] = labels[locale];
  return { publish, update, reset, stop, resume, replace, revision, generation, restricted, paused };
}
