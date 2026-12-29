import type { WorkspaceCollabContext } from '../../shims/contracts';
import type { Locale } from '../../i18n/types';

type ReadOnlyLabels = [
  frozenOwner: string,
  frozenMember: string,
  readOnly: string,
  manageBilling: string,
];

const labels: Record<Locale, ReadOnlyLabels> = {
  en: [
    'This workspace is read-only due to billing status. Existing projects can still be viewed and exported.',
    'This workspace is read-only due to billing status. Existing projects can still be viewed and exported. Contact the workspace owner to restore editing.',
    'This workspace is read-only. Existing projects can still be viewed and exported.',
    'Manage billing',
  ],
  'zh-CN': [
    '当前空间因账单状态处于只读模式，现有项目仍可查看和导出。',
    '当前空间因账单状态处于只读模式，现有项目仍可查看和导出，请联系空间所有者处理。',
    '当前空间处于只读模式，现有项目仍可查看和导出。',
    '前往处理账单',
  ],
  'zh-TW': [
    '目前空間因帳單狀態處於唯讀模式，現有專案仍可檢視與匯出。',
    '目前空間因帳單狀態處於唯讀模式，現有專案仍可檢視與匯出，請聯絡空間擁有者處理。',
    '目前空間處於唯讀模式，現有專案仍可檢視與匯出。',
    '前往處理帳單',
  ],
  id: [
    'Ruang kerja ini hanya-baca karena status penagihan. Proyek yang ada tetap dapat dilihat dan diekspor.',
    'Ruang kerja ini hanya-baca karena status penagihan. Proyek yang ada tetap dapat dilihat dan diekspor. Hubungi pemilik ruang kerja untuk memulihkan akses edit.',
    'Ruang kerja ini hanya-baca. Proyek yang ada tetap dapat dilihat dan diekspor.',
    'Kelola penagihan',
  ],
  de: [
    'Dieser Workspace ist aufgrund des Abrechnungsstatus schreibgeschützt. Bestehende Projekte können weiterhin angesehen und exportiert werden.',
    'Dieser Workspace ist aufgrund des Abrechnungsstatus schreibgeschützt. Bestehende Projekte können weiterhin angesehen und exportiert werden. Kontaktiere den Workspace-Inhaber, um die Bearbeitung wiederherzustellen.',
    'Dieser Workspace ist schreibgeschützt. Bestehende Projekte können weiterhin angesehen und exportiert werden.',
    'Abrechnung verwalten',
  ],
  'pt-BR': [
    'Este espaço de trabalho está somente leitura devido ao status de cobrança. Projetos existentes ainda podem ser visualizados e exportados.',
    'Este espaço de trabalho está somente leitura devido ao status de cobrança. Projetos existentes ainda podem ser visualizados e exportados. Contate o proprietário para restaurar a edição.',
    'Este espaço de trabalho está somente leitura. Projetos existentes ainda podem ser visualizados e exportados.',
    'Gerenciar cobrança',
  ],
  'es-ES': [
    'Este espacio de trabajo está en modo de solo lectura por el estado de facturación. Los proyectos existentes aún se pueden ver y exportar.',
    'Este espacio de trabajo está en modo de solo lectura por el estado de facturación. Los proyectos existentes aún se pueden ver y exportar. Contacta al propietario para restaurar la edición.',
    'Este espacio de trabajo está en modo de solo lectura. Los proyectos existentes aún se pueden ver y exportar.',
    'Gestionar facturación',
  ],
  ru: [
    'Рабочее пространство переведено в режим только для чтения из-за статуса оплаты. Существующие проекты по-прежнему можно просматривать и экспортировать.',
    'Рабочее пространство переведено в режим только для чтения из-за статуса оплаты. Существующие проекты можно просматривать и экспортировать. Обратитесь к владельцу для восстановления редактирования.',
    'Рабочее пространство находится в режиме только для чтения. Существующие проекты можно просматривать и экспортировать.',
    'Управление оплатой',
  ],
  fa: [
    'این فضای کاری به دلیل وضعیت صورت‌حساب در حالت فقط‌خواندنی است. پروژه‌های موجود همچنان قابل مشاهده و خروجی گرفتن هستند.',
    'این فضای کاری به دلیل وضعیت صورت‌حساب فقط‌خواندنی است. پروژه‌های موجود قابل مشاهده و خروجی گرفتن هستند. برای بازیابی ویرایش با مالک تماس بگیرید.',
    'این فضای کاری فقط‌خواندنی است. پروژه‌های موجود همچنان قابل مشاهده و خروجی گرفتن هستند.',
    'مدیریت صورت‌حساب',
  ],
  ar: [
    'مساحة العمل هذه للقراءة فقط بسبب حالة الفوترة. لا يزال بإمكانك عرض المشاريع الحالية وتصديرها.',
    'مساحة العمل هذه للقراءة فقط بسبب حالة الفوترة. لا يزال بإمكانك عرض المشاريع الحالية وتصديرها. تواصل مع المالك لاستعادة التحرير.',
    'مساحة العمل هذه للقراءة فقط. لا يزال بإمكانك عرض المشاريع الحالية وتصديرها.',
    'إدارة الفوترة',
  ],
  ja: [
    'このワークスペースは請求状況により読み取り専用です。既存のプロジェクトは引き続き閲覧・エクスポートできます。',
    'このワークスペースは請求状況により読み取り専用です。既存のプロジェクトは閲覧・エクスポートできます。編集を再開するには所有者に連絡してください。',
    'このワークスペースは読み取り専用です。既存のプロジェクトは引き続き閲覧・エクスポートできます。',
    '請求を管理',
  ],
  ko: [
    '결제 상태로 인해 이 워크스페이스는 읽기 전용입니다. 기존 프로젝트는 계속 보고 내보낼 수 있습니다.',
    '결제 상태로 인해 이 워크스페이스는 읽기 전용입니다. 기존 프로젝트는 계속 보고 내보낼 수 있습니다. 편집을 복구하려면 소유자에게 문의하세요.',
    '이 워크스페이스는 읽기 전용입니다. 기존 프로젝트는 계속 보고 내보낼 수 있습니다.',
    '결제 관리',
  ],
  pl: [
    'Ta przestrzeń robocza jest tylko do odczytu z powodu statusu płatności. Istniejące projekty nadal można przeglądać i eksportować.',
    'Ta przestrzeń robocza jest tylko do odczytu z powodu statusu płatności. Istniejące projekty można przeglądać i eksportować. Skontaktuj się z właścicielem, aby przywrócić edycję.',
    'Ta przestrzeń robocza jest tylko do odczytu. Istniejące projekty nadal można przeglądać i eksportować.',
    'Zarządzaj płatnościami',
  ],
  hu: [
    'Ez a munkaterület a számlázási állapot miatt csak olvasható. A meglévő projektek továbbra is megtekinthetők és exportálhatók.',
    'Ez a munkaterület a számlázási állapot miatt csak olvasható. A meglévő projektek megtekinthetők és exportálhatók. A szerkesztés visszaállításához keresd a tulajdonost.',
    'Ez a munkaterület csak olvasható. A meglévő projektek továbbra is megtekinthetők és exportálhatók.',
    'Számlázás kezelése',
  ],
  fr: [
    'Cet espace de travail est en lecture seule en raison de l’état de facturation. Les projets existants peuvent toujours être consultés et exportés.',
    'Cet espace de travail est en lecture seule en raison de l’état de facturation. Les projets existants peuvent être consultés et exportés. Contactez le propriétaire pour rétablir l’édition.',
    'Cet espace de travail est en lecture seule. Les projets existants peuvent toujours être consultés et exportés.',
    'Gérer la facturation',
  ],
  uk: [
    'Цей робочий простір доступний лише для читання через статус оплати. Наявні проєкти все ще можна переглядати та експортувати.',
    'Цей робочий простір лише для читання через статус оплати. Наявні проєкти можна переглядати та експортувати. Зверніться до власника, щоб відновити редагування.',
    'Цей робочий простір доступний лише для читання. Наявні проєкти все ще можна переглядати та експортувати.',
    'Керувати оплатою',
  ],
  tr: [
    'Bu çalışma alanı faturalandırma durumu nedeniyle salt okunur. Mevcut projeler yine görüntülenebilir ve dışa aktarılabilir.',
    'Bu çalışma alanı faturalandırma durumu nedeniyle salt okunur. Mevcut projeler görüntülenebilir ve dışa aktarılabilir. Düzenlemeyi geri yüklemek için alan sahibiyle iletişime geçin.',
    'Bu çalışma alanı salt okunur. Mevcut projeler yine görüntülenebilir ve dışa aktarılabilir.',
    'Faturalandırmayı yönet',
  ],
  th: [
    'พื้นที่ทำงานนี้อยู่ในโหมดอ่านอย่างเดียวเนื่องจากสถานะการเรียกเก็บเงิน โปรเจกต์ที่มีอยู่ยังสามารถดูและส่งออกได้',
    'พื้นที่ทำงานนี้อยู่ในโหมดอ่านอย่างเดียวเนื่องจากสถานะการเรียกเก็บเงิน โปรเจกต์ที่มีอยู่ยังดูและส่งออกได้ โปรดติดต่อเจ้าของพื้นที่ทำงานเพื่อกู้คืนการแก้ไข',
    'พื้นที่ทำงานนี้อยู่ในโหมดอ่านอย่างเดียว โปรเจกต์ที่มีอยู่ยังสามารถดูและส่งออกได้',
    'จัดการการเรียกเก็บเงิน',
  ],
  it: [
    'Questo spazio di lavoro è in sola lettura a causa dello stato di fatturazione. I progetti esistenti possono comunque essere visualizzati ed esportati.',
    'Questo spazio di lavoro è in sola lettura a causa dello stato di fatturazione. I progetti esistenti possono essere visualizzati ed esportati. Contatta il proprietario per ripristinare la modifica.',
    'Questo spazio di lavoro è in sola lettura. I progetti esistenti possono comunque essere visualizzati ed esportati.',
    'Gestisci fatturazione',
  ],
};

export function workspaceReadOnlyCopy(locale: Locale) {
  const [frozenOwner, frozenMember, readOnly, manageBilling] = labels[locale];
  return { frozenOwner, frozenMember, readOnly, manageBilling };
}

export function safeBillingConsoleUrl(raw?: string | null): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const url = new URL(raw);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function workspaceReadOnlyState(
  context: WorkspaceCollabContext,
  options?: { authenticated?: boolean },
) {
  const guest = options?.authenticated === false || context.workspaceId === 'guest';
  const readOnly = context.permissions?.canWriteSyncedFiles === false || context.billingState === 'locked';
  const billingFrozen = !guest && readOnly && (
    context.billingState === 'locked' || context.billingState === 'past_due'
    || context.lifecycleState === 'locked' || context.lifecycleState === 'billing_past_due'
  );
  const canManageBilling = !guest && context.permissions?.canManageBilling === true;
  const billingUrl = billingFrozen && canManageBilling ? safeBillingConsoleUrl(context.workspaceSettingsUrl) : undefined;
  const showBanner = readOnly && !guest;
  return { readOnly, billingFrozen, canManageBilling, billingUrl, showBanner };
}

export function workspaceReadOnlyMessage(
  locale: Locale,
  state: { readOnly: boolean; billingFrozen: boolean; canManageBilling: boolean },
): string {
  const copy = workspaceReadOnlyCopy(locale);
  if (!state.billingFrozen) return copy.readOnly;
  return state.canManageBilling ? copy.frozenOwner : copy.frozenMember;
}
