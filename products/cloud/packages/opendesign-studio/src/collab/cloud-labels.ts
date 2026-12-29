import type { Locale } from '../i18n/types';

// Project-specific copy shared by both header hosts.
export const cloudLabels: Record<Locale, [fork: string, privateLabel: string, resolve: string, resolved: string]> = {
  en: ['Fork to my projects', 'Only me', 'Resolve', 'Resolved'],
  'zh-CN': ['创建副本', '仅自己可见', '解决', '已解决'],
  'zh-TW': ['Fork 到我的專案', '僅自己可見', '解決', '已解決'],
  id: ['Fork ke proyek saya', 'Hanya saya', 'Selesaikan', 'Selesai'],
  de: ['In meine Projekte forken', 'Nur für mich', 'Erledigen', 'Erledigt'],
  'pt-BR': ['Criar fork nos meus projetos', 'Somente eu', 'Resolver', 'Resolvido'],
  'es-ES': ['Crear una copia en mis proyectos', 'Solo yo', 'Resolver', 'Resuelto'],
  ru: ['Создать копию в моих проектах', 'Только я', 'Решить', 'Решено'],
  fa: ['ایجاد کپی در پروژه‌های من', 'فقط من', 'حل کردن', 'حل شد'],
  ar: ['إنشاء نسخة في مشاريعي', 'أنا فقط', 'حلّ', 'تم الحل'],
  ja: ['マイプロジェクトにフォーク', '自分のみ', '解決する', '解決済み'],
  ko: ['내 프로젝트로 포크', '나만 보기', '해결', '해결됨'],
  pl: ['Utwórz kopię w moich projektach', 'Tylko ja', 'Rozwiąż', 'Rozwiązano'],
  hu: ['Másolás a projektjeim közé', 'Csak én', 'Megoldás', 'Megoldva'],
  fr: ['Dupliquer dans mes projets', 'Moi uniquement', 'Résoudre', 'Résolu'],
  uk: ['Створити копію в моїх проєктах', 'Лише я', 'Вирішити', 'Вирішено'],
  tr: ['Projelerime çatalla', 'Yalnızca ben', 'Çöz', 'Çözüldü'],
  th: ['สร้างสำเนาในโปรเจกต์ของฉัน', 'เฉพาะฉัน', 'แก้ไขแล้ว', 'แก้ไขแล้ว'],
  it: ['Duplica nei miei progetti', 'Solo io', 'Risolvi', 'Risolto'],
};
