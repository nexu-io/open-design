import type { Locale } from '../../i18n/types';

type Messages = [conflict: string, busy: string, purged: string, discard: string, saveFailed: string];
export const editorCopy: Record<Locale, Messages> = {
  en: ['A newer version is available. Your draft is still here.', 'Project busy. Retry saving shortly.', 'This version is no longer available.', 'Discard unsaved changes?', 'Save failed'],
  'zh-CN': ['已有新版本。你的草稿仍保留在此。', '项目正忙，请稍后重试保存。', '此版本已不可用。', '放弃未保存的更改？', '保存失败'],
  'zh-TW': ['已有新版本。你的草稿仍保留在此。', '專案忙碌中，請稍後再試儲存。', '此版本已無法使用。', '捨棄未儲存的變更？', '儲存失敗'],
  id: ['Ada versi baru. Draf Anda tetap di sini.', 'Proyek sibuk. Coba simpan lagi nanti.', 'Versi ini tidak lagi tersedia.', 'Buang perubahan yang belum disimpan?', 'Gagal menyimpan'],
  de: ['Neue Version verfügbar. Dein Entwurf bleibt hier.', 'Projekt belegt. Speichern gleich erneut versuchen.', 'Diese Version ist nicht mehr verfügbar.', 'Ungespeicherte Änderungen verwerfen?', 'Speichern fehlgeschlagen'],
  'pt-BR': ['Há uma nova versão. Seu rascunho continua aqui.', 'Projeto ocupado. Tente salvar novamente em breve.', 'Esta versão não está mais disponível.', 'Descartar alterações não salvas?', 'Falha ao salvar'],
  'es-ES': ['Hay una versión nueva. Tu borrador sigue aquí.', 'Proyecto ocupado. Vuelve a guardar en breve.', 'Esta versión ya no está disponible.', '¿Descartar los cambios sin guardar?', 'No se pudo guardar'],
  ru: ['Доступна новая версия. Черновик остался здесь.', 'Проект занят. Повторите сохранение позже.', 'Эта версия больше недоступна.', 'Отменить несохранённые изменения?', 'Не удалось сохранить'],
  fa: ['نسخه جدیدی موجود است. پیش‌نویس شما اینجاست.', 'پروژه مشغول است. کمی بعد دوباره ذخیره کنید.', 'این نسخه دیگر در دسترس نیست.', 'تغییرات ذخیره‌نشده حذف شوند؟', 'ذخیره انجام نشد'],
  ar: ['يتوفر إصدار أحدث. ما زالت مسودتك هنا.', 'المشروع مشغول. حاول الحفظ بعد قليل.', 'لم يعد هذا الإصدار متاحًا.', 'تجاهل التغييرات غير المحفوظة؟', 'تعذّر الحفظ'],
  ja: ['新しいバージョンがあります。下書きはここに残っています。', '処理中です。しばらくしてから再度保存してください。', 'このバージョンは利用できません。', '未保存の変更を破棄しますか？', '保存できませんでした'],
  ko: ['새 버전이 있습니다. 초안은 그대로 유지됩니다.', '작업 중입니다. 잠시 후 다시 저장하세요.', '이 버전은 더 이상 사용할 수 없습니다.', '저장하지 않은 변경 사항을 삭제할까요?', '저장 실패'],
  pl: ['Dostępna nowa wersja. Szkic pozostał tutaj.', 'Projekt zajęty. Spróbuj zapisać za chwilę.', 'Ta wersja nie jest już dostępna.', 'Odrzucić niezapisane zmiany?', 'Zapis nie powiódł się'],
  hu: ['Új verzió érhető el. A piszkozat itt maradt.', 'A projekt foglalt. Próbáld később menteni.', 'Ez a verzió már nem érhető el.', 'Elveted a nem mentett módosításokat?', 'Sikertelen mentés'],
  fr: ['Nouvelle version disponible. Votre brouillon est toujours ici.', 'Projet occupé. Réessayez bientôt.', 'Cette version est indisponible.', 'Abandonner les modifications non enregistrées ?', 'Échec de l’enregistrement'],
  uk: ['Доступна нова версія. Чернетка залишилася тут.', 'Проєкт зайнятий. Спробуйте зберегти пізніше.', 'Ця версія вже недоступна.', 'Відкинути незбережені зміни?', 'Не вдалося зберегти'],
  tr: ['Yeni sürüm var. Taslağınız hâlâ burada.', 'Proje meşgul. Biraz sonra tekrar kaydedin.', 'Bu sürüm artık kullanılamıyor.', 'Kaydedilmemiş değişiklikler silinsin mi?', 'Kaydedilemedi'],
  th: ['มีเวอร์ชันใหม่ ฉบับร่างของคุณยังอยู่ที่นี่', 'โปรเจกต์ไม่ว่าง โปรดลองบันทึกอีกครั้งในภายหลัง', 'เวอร์ชันนี้ไม่พร้อมใช้งานแล้ว', 'ทิ้งการเปลี่ยนแปลงที่ยังไม่ได้บันทึกหรือไม่', 'บันทึกไม่สำเร็จ'],
  it: ['Nuova versione disponibile. La bozza è ancora qui.', 'Progetto occupato. Riprova a salvare tra poco.', 'Questa versione non è più disponibile.', 'Scartare le modifiche non salvate?', 'Salvataggio non riuscito'],
};
