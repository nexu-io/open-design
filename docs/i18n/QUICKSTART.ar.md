<div dir="rtl">

# البدء السريع

<p align="center"><a href="../../QUICKSTART.md">English</a> · <a href="QUICKSTART.pt-BR.md">Português (Brasil)</a> · <a href="QUICKSTART.de.md">Deutsch</a> · <a href="QUICKSTART.fr.md">Français</a> · <a href="QUICKSTART.ja-JP.md">日本語</a> · <a href="QUICKSTART.ko.md">한국어</a> · <a href="QUICKSTART.zh-CN.md">简体中文</a> · <a href="QUICKSTART.zh-TW.md">繁體中文</a> · <a href="QUICKSTART.th.md">ภาษาไทย</a> · <a href="QUICKSTART.id.md">Bahasa Indonesia</a> · <b>العربية</b></p>

شغّل المنتج كاملًا على جهازك محليًا.

## متطلبات البيئة

- **Node.js:** `~24` (Node 24.x). يفرض المستودع هذا الإصدار عبر الحقل `package.json#engines`.
- **pnpm:** `10.33.x`. يثبّت المستودع الإصدار `pnpm@10.33.2` عبر الحقل `packageManager`، لذا استخدم Corepack ليُختار الإصدار المثبّت تلقائيًا.
- **نظام التشغيل:** macOS و Linux و WSL2 هي المسارات الأساسية. إذا كانت واجهات سطر الأوامر الخاصة بالوكلاء تعمل داخل WSL2، فاتبع [`دليل إعداد WSL2`](../../docs/wsl-setup.md). ويُدعم Windows الأصلي أيضًا، وراجع [`docs/windows-troubleshooting.md`](../../docs/windows-troubleshooting.md) لمشكلات إعداد PowerShell الشائعة.
- **واجهة سطر أوامر وكيل محلية (اختيارية):** يدعم OpenDesign سجلًّا من بيئات التشغيل المحلية (runtime)، ويشمل Claude Code و Codex و Devin for Terminal و OpenCode و Cursor Agent و Qwen و Qoder CLI و GitHub Copilot CLI وغيرها. القائمة الحالية موجودة في [`apps/daemon/src/runtimes/registry.ts`](../../apps/daemon/src/runtimes/registry.ts). إذا لم تكن أي واجهة مثبّتة، فاستخدم بيئة تشغيل تستخدم مفتاحك الخاص (BYOK) ومُعدّة من **الإعدادات**.

### واجهة سطر الأوامر المحلية و PATH

تفحص الخدمة الخلفية (daemon) متغيّر **`PATH`** لديك، إضافةً إلى مجلدات الأدوات الشائعة في حساب المستخدم. إذا ثبّتَّ واجهة سطر أوامر باستخدام **`npm install -g`** أو **Homebrew**، وما زال OpenDesign يعرضها على أنها *غير مثبّتة*، فقد يكون التطبيق يعمل بمسار `PATH` محدود لا يتضمن مجلد `bin` العام الخاص بـ npm أو Homebrew. وهذا شائع على macOS عندما لا يُشغَّل التطبيق من جلسة طرفية كاملة. تأكد من أن مجلد الملف التنفيذي موجود ضمن `PATH` للعملية التي تشغّل الخدمة الخلفية، ثم استخدم **إعادة المسح (Rescan)** في **النماذج ومقدمو الخدمات ← CLI محلي**.

تُعدّ [`nvm`](https://github.com/nvm-sh/nvm) و [`fnm`](https://github.com/Schniz/fnm) أدوات مساعدة اختيارية وليست جزءًا إلزاميًا من إعداد المشروع. إذا استخدمت إحداها، فثبّت Node 24 واختره قبل تشغيل pnpm:

```bash
# nvm
nvm install 24
nvm use 24

# fnm
fnm install 24
fnm use 24
```

ثم فعّل Corepack ودع المستودع يختار pnpm:

```bash
corepack enable
corepack pnpm --version   # should print 10.33.2
```

## إعداد Docker

شغّل OpenDesign داخل بيئة معزولة في حاوية (container) بالكامل، دون الحاجة إلى تثبيت Node.js أو pnpm على جهازك.

### المتطلبات

* Docker Desktop
* Docker Compose v2

تحقق من تثبيت Docker بشكل صحيح:

```bash
docker compose version
```

---

## تشغيل OpenDesign

من جذر المستودع:

1. انتقل إلى مجلد النشر (deploy) وانسخ قالب متغيّرات البيئة:

   ```bash
   cd deploy
   cp .env.example .env
   ```

2. أنشئ رمزًا (token) آمنًا:

   ```bash
   openssl rand -hex 32
   ```

3. افتح الملف `.env` في محرّرك، وابحث عن `OD_API_TOKEN=`، والصق الرمز الذي أنشأته فيه.

ثم شغّل الخدمة:

```bash
docker compose up -d
```

افتح التطبيق في متصفحك:

```text
http://127.0.0.1:7456
```

قد يستغرق التشغيل الأول بضع ثوانٍ بينما يسحب Docker أحدث صورة.

---

## أوامر Docker الشائعة

### عرض السجلات

```bash
docker compose logs -f
```

### إعادة تشغيل الحاويات

```bash
docker compose restart
```

### إيقاف الحاويات

```bash
docker compose down
```

### سحب أحدث صورة

```bash
docker compose pull
docker compose up -d
```

### حذف جميع بيانات التطبيق المحلية

```bash
docker compose down -v
```

---

## إعداد البيئة

أنشئ ملف `deploy/.env` لتجاوز الإعدادات الافتراضية. ابدأ من المثال المرفق:

```bash
cp deploy/.env.example deploy/.env
```

عدّل `deploy/.env` لتضع رمزك الخاص وتعدّل القيم الأخرى حسب الحاجة:

```env
# Port exposed on the host
OPEN_DESIGN_PORT=7456

# Container memory limit
OPEN_DESIGN_MEM_LIMIT=384m

# Allowed CORS origins
OPEN_DESIGN_ALLOWED_ORIGINS=https://yourdomain.com

# Docker image tag
OPEN_DESIGN_IMAGE=ghcr.io/nexu-io/od:latest

# Required API token for daemon security
# Generate one with: openssl rand -hex 32
OD_API_TOKEN=
```

---

## التخزين الدائم

قبل توثيق مسار تخزين دائم للخدمة الخلفية (daemon) أو تغييره أو اختياره، يجب أن تقرأ قسم **Daemon data directory contract** في الملف `AGENTS.md` بجذر المستودع. ولا يجوز لهذا الدليل إعادة صياغة هذا العقد أو تحديد مسارات التخزين.

---

## ملاحظات

* وضع Docker مناسب تمامًا للمساهمين الذين لا يريدون إعداد Node.js أو pnpm محليًا.
* تعرض الحاوية بناء الإنتاج من الخدمة الخلفية مباشرةً على المنفذ `7456`.
* لسير عمل التطوير والإعداد المحلي المتقدم، راجع بقية هذا الدليل.

---

## التشغيل بأمر واحد (وضع التطوير)

```bash
corepack enable
pnpm install
pnpm tools-dev run web # starts daemon + web in the foreground
# open the web URL printed by tools-dev
```

لتشغيل الواجهة المكتبية وجميع العمليات المساعدة المُدارة (sidecars) في الخلفية:

```bash
pnpm tools-dev # starts daemon + web + desktop in the background
```

عند أول تحميل، يكتشف التطبيق بيئات التشغيل المحلية المتاحة، ويعرض أيضًا بيئات تشغيل BYOK المُعدّة في **الإعدادات**. اختر بيئة تشغيل، وقالب تصميم (Template)، ونظام تصميم (Design System)، ثم اكتب موجّهًا (prompt) واضغط **إرسال (Send)**. تكتب بيئات التشغيل المحلية المنظَّمة ملفات المشروع الأساسية، وتبثّ أحداث الملفات والأدوات، ويتحدّث مساحة عمل الملفات والمعاينة (preview) من تلك الكتابات. أما التشغيلات النصية البسيطة وتشغيلات BYOK فتُعيد كتلة `<artifact>` كاملة لكي يحلّلها التطبيق المضيف. قبل توثيق أي مسار لتخزين المخرَجات (artifact) أو تغييره، يجب أن تقرأ `AGENTS.md` ← **Daemon data directory contract**.

يُحمَّل كتالوج **Design systems** من حزم `DESIGN.md` الموجودة في [`design-systems/`](../../design-systems/). اختر واحدًا لتطبيق لغة التصميم البصرية لتلك العلامة التجارية على المخرَج.

يأتي كتالوج **Templates** من [`design-templates/`](../../design-templates/)، ويجمع صيغ المخرَجات للنماذج الأولية (prototypes) والعروض التقديمية (decks) والمستندات والصور والفيديو والصوت. أما [`skills/`](../../skills/) فمخصّصة للقدرات الوظيفية التي يستدعيها الوكيل أثناء عمله. اقرن القالب بنظام تصميم لإنتاج مخرَج بلغة التصميم البصرية التي اخترتها.

## أوامر أخرى

```bash
pnpm tools-dev                 # daemon + web + desktop in the background
pnpm tools-dev start web       # daemon + web in the background
pnpm tools-dev run web         # daemon + web in the foreground (e2e/dev server)
pnpm tools-dev restart         # restart daemon + web + desktop
pnpm tools-dev restart --daemon-port 7457 --web-port 5175
pnpm tools-dev status          # inspect managed runtimes
pnpm tools-dev logs            # show daemon/web/desktop logs
pnpm tools-dev check           # status + recent logs + common diagnostics
pnpm tools-dev stop            # stop managed runtimes
pnpm --filter @open-design/daemon build  # build apps/daemon/dist/cli.js for `od`
pnpm --filter @open-design/web build     # build the web package when needed
pnpm typecheck                 # workspace typecheck
```

`pnpm tools-dev` هو نقطة الدخول المحلية الوحيدة لإدارة دورة حياة التشغيل. لا تستخدم الأسماء المستعارة القديمة التي أُزيلت من الجذر (`pnpm dev` و `pnpm dev:all` و `pnpm daemon` و `pnpm preview` و `pnpm start`).

يحمّل `tools-dev` ملفات متغيّرات البيئة الخاصة بمساحة العمل تلقائيًا قبل تحديد المنافذ والمساحات الاسمية (namespaces) وبيئات العمليات الفرعية (child process). ترتيب الأولوية الافتراضي هو `.env.development.local` ثم `.env.local` ثم `.env.development` ثم `.env`. وتتجاوز ملفات البيئة متغيّرات الصدفة (shell) الموجودة في الجلسة، فتكون إعدادات المشروع المحلية هي الغالبة. استخدم `--no-env-file` لتعطيل التحميل، أو كرّر `--env-file <path>` لاستخدام ملفات بيئة محددة بدلًا منها.

تستخدم الخدمة الخلفية للتطوير واجهة Vela CLI المثبّتة لمساحة العمل عبر `pnpm install`، مع رفيقها المتوافق OpenCode. وهذا يمنع أن يقبل `vela` عامّ قديم تسجيل الدخول ثم يفشل في الفوترة الخاصة بمساحة العمل أو في بدء المهام. ومع ذلك، يبقى `VELA_BIN` الصريح أو اختيار متغيّرات البيئة في **الإعدادات ← CLI** هو الأولى. يطبع التشغيل اسم الملف التنفيذي المختار لمساحة العمل، وإذا كانت الحزمة الاختيارية غير موجودة فإنه يحذّر قبل الرجوع إلى `PATH`.

أثناء التطوير المحلي، يشغّل `tools-dev` الخدمة الخلفية أولًا، ويمرّر منفذها إلى `apps/web`. ويعيد الملف `apps/web/next.config.ts` توجيه `/api/*` و `/artifacts/*` و `/frames/*` إلى منفذ الخدمة الخلفية، فيستطيع تطبيق App Router التخاطب مع عملية Express الشقيقة دون إعداد CORS.

## فحوص توليد الوسائط وموزّع الوكلاء

تستدعي مهارات الصور والفيديو والصوت و HyperFrames واجهة سطر الأوامر المحلية `od` عبر متغيّرات البيئة التي تحقنها الخدمة الخلفية عند تشغيل الوكيل:

- `OD_BIN`: المسار المطلق إلى `apps/daemon/dist/cli.js`.
- `OD_DAEMON_URL`: عنوان الخدمة الخلفية قيد التشغيل.
- `OD_PROJECT_ID`: معرّف المشروع النشط.
- `OD_PROJECT_DIR`: مجلد ملفات المشروع النشط.

إذا فشل توليد الوسائط برسالة `OD_BIN: parameter not set`، أو بسبب غياب `apps/daemon/dist/cli.js`، أو برسالة `failed to reach daemon at http://127.0.0.1:0`، فأعد بناء واجهة سطر أوامر الخدمة الخلفية، ثم أعد تشغيل بيئة التشغيل المُدارة:

```bash
pnpm --filter @open-design/daemon build
pnpm tools-dev restart --daemon-port 7457 --web-port 5175
ls -la apps/daemon/dist/cli.js
curl -s http://127.0.0.1:7457/api/health
```

ثم افتح المشروع من تطبيق OpenDesign مرة أخرى، بدلًا من استئناف جلسة وكيل قديمة في الطرفية. وينبغي أن يرى الوكيل الذي شغّلته الخدمة الخلفية قيمًا كهذه:

```bash
echo "OD_BIN=$OD_BIN"
echo "OD_PROJECT_ID=$OD_PROJECT_ID"
echo "OD_PROJECT_DIR=$OD_PROJECT_DIR"
echo "OD_DAEMON_URL=$OD_DAEMON_URL"
ls -la "$OD_BIN"
```

يجب أن يكون `OD_DAEMON_URL` منفذًا حقيقيًا للخدمة الخلفية مثل `http://127.0.0.1:7457`، وليس `http://127.0.0.1:0`. فالقيمة `:0` ليست سوى تلميح داخلي لبدء التشغيل يعني «اختر منفذًا حرًا»، ولا ينبغي أن تتسرب إلى جلسات الوكيل.

في وضع الإنتاج الذي تعمل فيه الخدمة الخلفية وحدها، تقدّم الخدمة الخلفية تصدير Next.js الثابت بنفسها عبر `http://127.0.0.1:7456`، ولذلك لا يشارك أي بروكسي عكسي (reverse proxy) في ذلك.

إذا وضعت nginx أمام الخدمة الخلفية، فأبقِ مسارات SSE بلا تخزين مؤقت (buffering) وبلا ضغط. ومن الأخطاء الشائعة أن تُظهر وحدة تحكم المتصفح الرسالة `net::ERR_INCOMPLETE_CHUNKED_ENCODING 200 (OK)` بعد 80 إلى 90 ثانية، لأن `gzip on` في nginx يخزّن مؤقتًا استجابات SSE المقسّمة (chunked) حتى حين ترسل الخدمة الخلفية الترويسة `X-Accel-Buffering: no`.

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:7456;

    proxy_buffering off;
    gzip off;

    proxy_read_timeout 86400s;
    proxy_send_timeout 86400s;
    proxy_http_version 1.1;
    proxy_set_header Connection "";

    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## نمطا التنفيذ

| الوضع | قيمة المنتقي | كيف يسير الطلب |
|---|---|---|
| **واجهة سطر الأوامر المحلية** (الافتراضي عندما تكتشف الخدمة الخلفية وكيلًا) | "CLI محلي" | الواجهة الأمامية ← `/api/chat` في الخدمة الخلفية ← `spawn(<agent>, ...)` ← أحداث الأدوات والملفات المنظَّمة عبر SSE ← ملفات المشروع ← المعاينة. أما واجهات سطر الأوامر ذات البث النصي فتستخدم مسار المخرَج النصي بدلًا من ذلك. |
| **وضع API** (احتياطي عند عدم وجود واجهة سطر أوامر) | "Anthropic API" / "OpenAI API" / "Atlas Cloud" / "Azure OpenAI" / "Google Gemini" | الواجهة الأمامية ← `/api/proxy/{provider}/stream` في الخدمة الخلفية ← بثّ SSE من المزوّد بعد توحيده إلى `delta/end/error` ← محلّل `<artifact>` ← المعاينة |

ينتهي الوضعان في مساحة الملفات نفسها والمعاينة المعزولة (sandbox)، لكن عقود التسليم بينهما مختلفة. تكتب بيئات التشغيل القادرة على التعامل مع نظام الملفات ملفات المشروع الأساسية، ولا يجوز أن تُكرّر مصدرها داخل `<artifact>`. أما التشغيلات النصية البسيطة وتشغيلات BYOK فليس لديها أدوات ملفات، لذلك يكون المخرَج الأساسي لها هو صفحة HTML كاملة داخل `<artifact>`. يُختار ملف تعريف التنفيذ (execution profile) من ناقل بيئة التشغيل، وتستقبل واجهات سطر الأوامر المحلية الموجّه المُركَّب عبر شكل الاستدعاء الذي يعلنه تعريف بيئة التشغيل الخاص بها.

## تركيب الموجّه

عند كل إرسال، يبني التطبيق موجّه نظام (system prompt) من ثلاث طبقات ويرسله إلى المزوّد:

```
BASE_SYSTEM_PROMPT   (execution-profile-specific file or <artifact> handoff)
   + active design system body  (DESIGN.md — palette/type/layout)
   + active skill body          (SKILL.md — workflow and output rules)
```

غيّر المهارة (Skill) أو نظام التصميم من الشريط العلوي، وسيستخدم الإرسال التالي المكدّس الجديد. تُخزَّن محتوى الملفات مؤقتًا في الذاكرة لكل جلسة، فيكون هناك طلب واحد من الخدمة الخلفية لكل اختيار.

## خريطة الملفات

```
open-design/
├── apps/
│   ├── daemon/                # Node/Express — spawns local agents + serves APIs
│   │   └── src/
│   │       ├── cli.ts             # `od` bin entry
│   │       ├── server.ts          # /api/* + static serving
│   │       ├── agents.ts          # compatibility exports for the runtime modules
│   │       ├── runtimes/
│   │       │   ├── registry.ts    # supported runtime registry
│   │       │   └── defs/          # per-runtime launch and argument definitions
│   │       ├── skills.ts          # SKILL.md loader (frontmatter parser)
│   │       └── design-systems/    # DESIGN.md loader and services
│   │   ├── sidecar/           # tools-dev daemon sidecar wrapper
│   │   └── tests/             # daemon package tests
│   ├── web/                   # Next.js 16 App Router + React client
│       ├── app/               # App Router entrypoints
│       ├── src/               # React + TypeScript client/runtime modules
│       │   ├── App.tsx        # orchestrates mode / skill / DS pickers + send
│       │   ├── providers/     # daemon + BYOK API transports
│       │   ├── prompts/       # system, discovery, directions, deck framework
│       │   ├── artifacts/     # text-artifact parsing + artifact manifests
│       │   ├── runtime/       # iframe srcdoc, markdown, export helpers
│       │   └── state/         # localStorage + daemon-backed project state
│       ├── sidecar/           # tools-dev web sidecar wrapper
│       └── next.config.ts     # tools-dev rewrites + prod apps/web/out export config
│   └── desktop/               # Electron runtime, launched/inspected by tools-dev
├── packages/
│   ├── contracts/             # shared web/daemon app contracts
│   ├── sidecar-proto/         # OpenDesign sidecar protocol contract
│   ├── sidecar/               # generic sidecar runtime primitives
│   └── platform/              # generic process/platform primitives
├── tools/dev/                 # `pnpm tools-dev` lifecycle and inspect CLI
├── e2e/                       # Playwright UI + external integration/Vitest harness
├── skills/                    # functional capabilities invoked mid-task
├── design-templates/          # rendering catalog for prototypes, decks, docs, and media
├── design-systems/            # brand packages rooted at DESIGN.md
├── scripts/sync-design-systems.ts    # re-import from upstream getdesign tarball
├── docs/                      # product vision + spec
├── pnpm-workspace.yaml        # apps/* + packages/* + tools/* + e2e
└── package.json               # root quality scripts + `od` bin
```

## استكشاف الأخطاء وإصلاحها

- **فشل تحميل `better-sqlite3` أو عدم تطابق ABI بعد تغيير إصدار Node.js** — يعيد `pnpm install` تشغيل `postinstall` تلقائيًا، ويعيد بناء الإضافة الأصلية (native addon) لإصدار Node.js الحالي. لإعادة البناء يدويًا أو للتحقق من الإصلاح: `pnpm --filter @open-design/daemon rebuild better-sqlite3` ثم `pnpm --filter @open-design/daemon exec node -e "require('better-sqlite3')"`. يتطلب ذلك أدوات بناء: `python3` و `make` و `g++` (أو `clang++`). وإذا كنت تستخدم `ignore-scripts=true` في ملف `.npmrc` (وهو شائع في حزم AUR)، فشغّل `pnpm bootstrap` بعد `pnpm install`.
- **"no agents found on PATH"** — ثبّت إحدى بيئات التشغيل المحلية المسجّلة في [`apps/daemon/src/runtimes/registry.ts`](../../apps/daemon/src/runtimes/registry.ts)، وتأكد من أن الخدمة الخلفية ترى ملفها التنفيذي، ثم استخدم **إعادة المسح (Rescan)** في **النماذج ومقدمو الخدمات ← CLI محلي**. أو اضبط بيئة تشغيل BYOK من **الإعدادات**.
- **ينتهي Claude Code برمز الخروج 1** — تمكّن OpenDesign من تشغيل `claude`، لكن التشغيل غير التفاعلي الذي شغّلته فشل قبل إنتاج أي استجابة. من الصدفة نفسها أو بيئة التطبيق نفسها التي تشغّل OpenDesign، تحقّق مما يلي:
  ```bash
  claude --version
  claude auth status --text
  printf 'hello' | claude -p --output-format stream-json --verbose --permission-mode bypassPermissions
  ```
  إذا أظهر الاختبار السريع الرمز `401` أو `apiKeySource: "none"` أو أي خطأ مصادقة آخر دون نقطة نهاية مخصّصة، فشغّل `claude` واستخدم `/login` واخرج من Claude، ثم أعد المحاولة في OpenDesign. وإذا كنت تستخدم عدة ملفات تعريف لـ Claude، فاضبط **النماذج ومقدمو الخدمات ← CLI محلي ← مجلد إعدادات Claude Code** ليشير إلى مسار الملف الشخصي، مثل `~/.claude-2`. وإذا كان `ANTHROPIC_BASE_URL` أو بروكسي (proxy) مضبوطًا، فتحقق من عنوان نقطة النهاية وبيانات اعتماد الوكيل وإعدادات مصادقة نقطة النهاية وصلاحية الوصول إلى النموذج؛ ولا تُزِل نقطة النهاية المخصّصة إلا إذا أردت إعادة المحاولة بمصادقة Claude Code القياسية. وعلى Windows، يستخدم PowerShell الأصلي و WSL تثبيتين منفصلين لـ Claude ومخزنين منفصلين لبيانات الاعتماد؛ أعد المصادقة في البيئة نفسها التي يستخدمها OpenDesign، وتحقق من Windows Credential Manager إذا لم يُصلح `/login` بيانات الاعتماد الأصلية في Windows.
- **خطأ 500 من الخدمة الخلفية على `/api/chat`** — راجع طرفية الخدمة الخلفية لقراءة آخر سطور stderr؛ غالبًا ما ترفض واجهة سطر الأوامر معاملاتها. تأخذ الواجهات المختلفة أشكال متجه الوسائط (argv) مختلفة، لذا افحص التعريف المطابق في `apps/daemon/src/runtimes/defs/` إذا احتجت إلى تعديل أحدها.
- **يُبلغ توليد الوسائط عن غياب `OD_BIN` أو أن عنوان الخدمة الخلفية هو `:0`** — شغّل فحوص موزّع الوسائط الواردة أعلاه. لا تستأنف جلسة CLI القديمة، بل أعد فتح المشروع من تطبيق OpenDesign حتى تحقن الخدمة الخلفية متغيّرات `OD_*` جديدة.
- **يحمّل Codex سياق إضافات (plugins) أكثر من اللازم** — شغّل OpenDesign بالأمر `OD_CODEX_DISABLE_PLUGINS=1 pnpm tools-dev` ليعمل Codex الذي تشغّله الخدمة الخلفية بالخيار `--disable plugins`.
- **المخرَج لا يُعرض أبدًا (artifact never renders)** — حدّد أولًا ملف التسليم الخاص بالتشغيل. بالنسبة إلى بيئة تشغيل محلية قادرة على التعامل مع الملفات، تأكد من أن الوكيل أنشأ ملف مشروع قابلًا للمعاينة، وأن أحداث كتابة الملفات وصلت إلى الخدمة الخلفية؛ ولا ينبغي أن يُخرج المصدر داخل `<artifact>`. أما بالنسبة إلى تشغيل نصي بسيط أو BYOK، فتأكد من أن الاستجابة تحتوي على كتلة `<artifact>` واحدة كاملة. وافحص سجلات الخدمة الخلفية لمعرفة أول حدّ فشل، بدلًا من أن تطلب من بيئة تعمل بالملفات أن ترجع إلى المصدر المضمّن.
- **نافذة مصادقة المتصفح على macOS** — أبقِ الشبكة الافتراضية (bridge) في Docker Desktop كما هي. سجّل الدخول باسم المستخدم `open-design`، واستخدم قيمة `OD_API_TOKEN` من الملف `deploy/.env` ككلمة مرور. لا يلزم استخدام شبكة المضيف (host networking). راجع [`deploy/README.md` — Docker Desktop على macOS](../../deploy/README.md#docker-desktop-on-macos).

## الربط بالرؤية

هذا الدليل هو النسخة القابلة للتشغيل من المواصفات الموجودة في [`docs/`](../../docs/)، وتصف المواصفات الاتجاه الذي سينمو فيه المشروع (راجع [`docs/roadmap.md`](../../docs/roadmap.md)). وهذه أبرز النقاط:

- يصف `docs/architecture.md` المكدّس المنشور: Next.js 16 App Router في الواجهة الأمامية، والخدمة الخلفية المحلية خلفها، وإعادة التوجيه في `apps/web/next.config.ts` أثناء التطوير حتى تبقى مخاطبة المتصفح لواجهة `/api` نفسها.
- يصف `docs/skills-protocol.md` صيغة الترويسة الوصفية (frontmatter) الحالية في `SKILL.md` و `od:`، والفصل بين المهارات الوظيفية وقوالب العرض. ومصدر الحقيقة للمحلل والتطبيع هو `apps/daemon/src/skills.ts`.
- يصف `docs/agent-adapters.md` عقد المُهايئ (adapter). وتعيش إعدادات التشغيل والنماذج وبث البيانات الخاصة بكل بيئة تشغيل في `apps/daemon/src/runtimes/defs/`، مع التسجيل في `apps/daemon/src/runtimes/registry.ts`. و `apps/daemon/src/agents.ts` سطح توافق للتصدير فقط.
- يميّز `docs/modes.md` بين علامات التبويب الست في «New Project» والأوضاع الموحَّدة السبعة في السجل (`prototype` و `deck` و `template` و `design-system` و `image` و `video` و `audio`).

</div>
