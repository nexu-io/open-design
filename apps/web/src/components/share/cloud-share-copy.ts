import type { Locale } from '../../i18n/types';

type Labels = [
  publish: string, update: string, reset: string, stop: string, resume: string, replace: string,
  revision: string, generation: string, restricted: string, paused: string,
];

const labels: Record<Locale, Labels> = {
  en: ['Publish', 'Update shared version', 'Reset link', 'Pause sharing', 'Resume sharing', 'Get a new link',
    'Snapshot revision', 'Generation', 'Only project editors and owners can publish.', 'Sharing is paused. Visitors see HTTP 410. The short link is reserved.'],
  'zh-CN': ['发布', '更新分享版本', '重置链接', '暂停分享', '恢复分享', '更换新链接',
    '快照修订号', '发布代次', '仅项目编辑者和所有者可发布。', '分享已暂停。访客访问时会收到 HTTP 410，短链接仍保留。'],
  'zh-TW': ['發布', '更新分享版本', '重設連結', '暫停分享', '恢復分享', '更換新連結',
    '快照修訂號', '發布代次', '僅專案編輯者和擁有者可發布。', '分享已暫停。訪客會收到 HTTP 410，短連結仍保留。'],
  id: ['Terbitkan', 'Perbarui versi bersama', 'Atur ulang tautan', 'Jeda berbagi', 'Lanjutkan berbagi', 'Buat tautan baru',
    'Revisi cuplikan', 'Generasi', 'Hanya editor dan pemilik proyek yang dapat menerbitkan.', 'Berbagi dijeda. Pengunjung menerima HTTP 410. Tautan pendek tetap dicadangkan.'],
  de: ['Veröffentlichen', 'Geteilte Version aktualisieren', 'Link zurücksetzen', 'Freigabe pausieren', 'Freigabe fortsetzen', 'Neuen Link erstellen',
    'Snapshot-Revision', 'Generation', 'Nur Projektbearbeiter und -inhaber können veröffentlichen.', 'Freigabe pausiert. Besucher erhalten HTTP 410. Der Kurzlink bleibt reserviert.'],
  'pt-BR': ['Publicar', 'Atualizar versão compartilhada', 'Redefinir link', 'Pausar compartilhamento', 'Retomar compartilhamento', 'Gerar novo link',
    'Revisão do instantâneo', 'Geração', 'Somente editores e proprietários do projeto podem publicar.', 'Compartilhamento pausado. Visitantes recebem HTTP 410. O link curto continua reservado.'],
  'es-ES': ['Publicar', 'Actualizar versión compartida', 'Restablecer enlace', 'Pausar uso compartido', 'Volver a compartir', 'Crear otro enlace',
    'Revisión de la captura', 'Generación', 'Solo los editores y propietarios del proyecto pueden publicar.', 'Se ha pausado el uso compartido. Los visitantes reciben HTTP 410. El enlace corto sigue reservado.'],
  ru: ['Опубликовать', 'Обновить общую версию', 'Сбросить ссылку', 'Приостановить доступ', 'Возобновить доступ', 'Создать новую ссылку',
    'Редакция снимка', 'Поколение', 'Публиковать могут только редакторы и владельцы проекта.', 'Доступ приостановлен. Посетители получают HTTP 410. Короткая ссылка зарезервирована.'],
  fa: ['انتشار', 'به‌روزرسانی نسخهٔ مشترک', 'بازنشانی پیوند', 'توقف اشتراک‌گذاری', 'ادامهٔ اشتراک‌گذاری', 'ایجاد پیوند جدید',
    'بازبینی تصویر لحظه‌ای', 'نسل', 'فقط ویرایشگران و مالکان پروژه می‌توانند منتشر کنند.', 'اشتراک‌گذاری متوقف است. بازدیدکنندگان HTTP 410 دریافت می‌کنند. پیوند کوتاه محفوظ است.'],
  ar: ['نشر', 'تحديث النسخة المشتركة', 'إعادة ضبط الرابط', 'إيقاف المشاركة مؤقتًا', 'استئناف المشاركة', 'إنشاء رابط جديد',
    'مراجعة اللقطة', 'الجيل', 'يمكن لمحرري المشروع ومالكيه فقط النشر.', 'المشاركة متوقفة مؤقتًا. يتلقى الزوار HTTP 410. يظل الرابط المختصر محجوزًا.'],
  ja: ['公開', '共有バージョンを更新', 'リンクをリセット', '共有を一時停止', '共有を再開', '新しいリンクに変更',
    'スナップショットのリビジョン', '世代', '公開できるのはプロジェクトの編集者と所有者のみです。', '共有は一時停止中です。訪問者には HTTP 410 が返され、短縮リンクは保持されます。'],
  ko: ['게시', '공유 버전 업데이트', '링크 재설정', '공유 일시 중지', '공유 재개', '새 링크 만들기',
    '스냅샷 리비전', '세대', '프로젝트 편집자와 소유자만 게시할 수 있습니다.', '공유가 일시 중지되었습니다. 방문자에게 HTTP 410이 표시되며 단축 링크는 유지됩니다.'],
  pl: ['Opublikuj', 'Zaktualizuj udostępnioną wersję', 'Zresetuj link', 'Wstrzymaj udostępnianie', 'Wznów udostępnianie', 'Utwórz nowy link',
    'Wersja migawki', 'Generacja', 'Tylko redaktorzy i właściciele projektu mogą publikować.', 'Udostępnianie wstrzymano. Odwiedzający otrzymują HTTP 410. Krótki link pozostaje zarezerwowany.'],
  hu: ['Közzététel', 'Megosztott verzió frissítése', 'Hivatkozás visszaállítása', 'Megosztás szüneteltetése', 'Megosztás folytatása', 'Új hivatkozás létrehozása',
    'Pillanatkép verziója', 'Generáció', 'Csak a projekt szerkesztői és tulajdonosai tehetnek közzé.', 'A megosztás szünetel. A látogatók HTTP 410 kódot kapnak. A rövid hivatkozás foglalt marad.'],
  fr: ['Publier', 'Actualiser la version partagée', 'Réinitialiser le lien', 'Suspendre le partage', 'Reprendre le partage', 'Créer un nouveau lien',
    'Révision de l’instantané', 'Génération', 'Seuls les éditeurs et propriétaires du projet peuvent publier.', 'Partage suspendu. Les visiteurs reçoivent le code HTTP 410. Le lien court reste réservé.'],
  uk: ['Опублікувати', 'Оновити спільну версію', 'Скинути посилання', 'Призупинити доступ', 'Відновити доступ', 'Створити нове посилання',
    'Редакція знімка', 'Покоління', 'Публікувати можуть лише редактори та власники проєкту.', 'Доступ призупинено. Відвідувачі отримують HTTP 410. Коротке посилання зарезервовано.'],
  tr: ['Yayımla', 'Paylaşılan sürümü güncelle', 'Bağlantıyı sıfırla', 'Paylaşımı duraklat', 'Paylaşımı sürdür', 'Yeni bağlantı oluştur',
    'Anlık görüntü revizyonu', 'Nesil', 'Yalnızca proje editörleri ve sahipleri yayımlayabilir.', 'Paylaşım duraklatıldı. Ziyaretçiler HTTP 410 alır. Kısa bağlantı saklı tutulur.'],
  th: ['เผยแพร่', 'อัปเดตเวอร์ชันที่แชร์', 'รีเซ็ตลิงก์', 'หยุดแชร์ชั่วคราว', 'แชร์ต่อ', 'สร้างลิงก์ใหม่',
    'รุ่นของสแนปช็อต', 'รุ่นการเผยแพร่', 'เฉพาะผู้แก้ไขและเจ้าของโปรเจกต์เท่านั้นที่เผยแพร่ได้', 'หยุดแชร์ชั่วคราว ผู้เข้าชมจะได้รับ HTTP 410 และลิงก์สั้นยังคงสงวนไว้'],
  it: ['Pubblica', 'Aggiorna versione condivisa', 'Reimposta link', 'Sospendi condivisione', 'Riprendi condivisione', 'Crea nuovo link',
    'Revisione istantanea', 'Generazione', 'Solo gli editor e i proprietari del progetto possono pubblicare.', 'Condivisione sospesa. I visitatori ricevono HTTP 410. Il link breve resta riservato.'],
};

export function cloudShareCopy(locale: Locale) {
  const [publish, update, reset, stop, resume, replace, revision, generation, restricted, paused] = labels[locale];
  return { publish, update, reset, stop, resume, replace, revision, generation, restricted, paused };
}
