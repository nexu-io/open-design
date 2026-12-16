import type { Locale } from '../i18n/types';

// Project-specific copy shared by both header hosts.
export const cloudLabels: Record<Locale, [fork: string, privateLabel: string, resolve: string, resolved: string]> = {
  en: ['Fork to my projects', 'Private', 'Resolve', 'Resolved'],
  'zh-CN': ['Fork 到我的项目', '私有', '解决', '已解决'],
  'zh-TW': ['Fork 到我的專案', '私人', '解決', '已解決'],
  id: ['Fork ke proyek saya', 'Pribadi', 'Selesaikan', 'Selesai'],
  de: ['In meine Projekte forken', 'Privat', 'Erledigen', 'Erledigt'],
  'pt-BR': ['Criar fork nos meus projetos', 'Privado', 'Resolver', 'Resolvido'],
  'es-ES': ['Crear una copia en mis proyectos', 'Privado', 'Resolver', 'Resuelto'],
  ru: ['Создать копию в моих проектах', 'Личный', 'Решить', 'Решено'],
  fa: ['ایجاد کپی در پروژه‌های من', 'خصوصی', 'حل کردن', 'حل شد'],
  ar: ['إنشاء نسخة في مشاريعي', 'خاص', 'حلّ', 'تم الحل'],
  ja: ['マイプロジェクトにフォーク', '非公開', '解決する', '解決済み'],
  ko: ['내 프로젝트로 포크', '비공개', '해결', '해결됨'],
  pl: ['Utwórz kopię w moich projektach', 'Prywatny', 'Rozwiąż', 'Rozwiązano'],
  hu: ['Másolás a projektjeim közé', 'Privát', 'Megoldás', 'Megoldva'],
  fr: ['Dupliquer dans mes projets', 'Privé', 'Résoudre', 'Résolu'],
  uk: ['Створити копію в моїх проєктах', 'Приватний', 'Вирішити', 'Вирішено'],
  tr: ['Projelerime çatalla', 'Özel', 'Çöz', 'Çözüldü'],
  th: ['สร้างสำเนาในโปรเจกต์ของฉัน', 'ส่วนตัว', 'แก้ไขแล้ว', 'แก้ไขแล้ว'],
  it: ['Duplica nei miei progetti', 'Privato', 'Risolvi', 'Risolto'],
};
