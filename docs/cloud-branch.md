# cloud/main · Design Studio 上云联调

`cloud/main` 是 OpenDesign 上云专用的长期主干，独立演进，不需要从 `main` 同步代码。
上云开发请从 `cloud/main` 创建分支，通过 PR 合回 `cloud/main`。

该分支最初从 `main` 切出，首次合入 `heggria/od-platform-shell`，保留原提交。

同一套 Web 客户端既可以由 Next.js 独立运行，也可以通过 `./App` 挂载到 od-platform 的
`design` 产品位。壳接管导航、语言和会话，独立版继续使用自己的路由和资源路径。

## 独立运行

使用 Node.js 24 和 Corepack，以下命令在仓库根目录执行。先按
[Daemon data directory contract](../AGENTS.md#daemon-data-directory-contract)
设置独立的 `OD_DATA_DIR`，仅用样例数据和模拟账号。以下端口为本地示例，若已占用请同步替换。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm tools-dev run web \
  --no-env-file --namespace cloud-design --daemon-port 8457 --web-port 8475
```

访问 http://127.0.0.1:8475 ，确认项目列表、项目打开与预览。

## 在本地壳中加载

这个入口面向 OD 云工作台开发。它直接启动壳、挂载模块和真实的 cloud-api 挂载监听，无需先运行独立版、Next.js、daemon 或 `shell:serve-local`。只在本机运行，使用独立的浏览器窗口和合成数据。

### 首次准备

将两个仓库检出到同一父目录。平台需要 [`feat/design-dev-runtime`](https://github.com/nexu-io/od-platform/pull/373)（基于 od-platform #356，提供本地签名和 Motion 会话），当前平台主干和已发布的 alpha.3 缺少这些接口。请只加载可信的本地检出。已验证的平台提交为 `a8dbad95f6869654e5b520a73fcf92df57f38db8`。命令读取该检出的 `packages/dev-runtime/dist`，切换平台分支或提交后请重新执行 `pnpm build`，再重启 Design。

平台使用 Node.js 26，Design 使用 Node.js 24，分别按各自仓库的 `packageManager` 安装 pnpm。需要本机 Docker Engine 28 或更新版本（本地 socket，支持回环端口映射和 tmpfs），以及 PostgreSQL 16 镜像。Docker 28 以前的版本存在[回环发布端口可从同网段访问的问题](https://docs.docker.com/engine/network/port-publishing/)。

在 od-platform 根目录使用 Node.js 26 执行一次。

```sh
git switch feat/design-dev-runtime
pnpm install --frozen-lockfile
pnpm build
```

在 open-design 根目录使用 Node.js 24 执行一次。当前开发入口位于基于 #9994 的 `feat/design-dev-platform`。

```sh
git switch feat/design-dev-platform
corepack enable
pnpm install --frozen-lockfile
docker pull postgres:16
```

### 日常启动

在 open-design 根目录执行以下命令。

```sh
pnpm tools-dev run platform
```

等终端显示 Ready 后打开 http://127.0.0.1:18746/design 。平台目录不在相邻位置时传 `--platform-root /path/to/od-platform`。端口占用时传 `--web-port 18747`，按终端地址打开，保留主机名 `127.0.0.1`。

| 看到的页面 | 对应配置与检查方法 |
| --- | --- |
| 云工作台 | 新命令默认开启 `platformSession`。在 Design Studio 首页选择 **我的设计（My designs）**，打开 **Coastal notes**，切换代码和预览，可看到样例正文。旧版首页直接列出项目。 |
| 本地欢迎页 | 旧的纯挂载夹具未开启 `platformSession`，两次云会话探测均返回 404，且本地没有项目。该模式只能检查壳与 frame。 |
| OpenDesign platform session unavailable | 要求平台会话的挂载（包括 #9995）在壳无法提供会话时不会创建 frame。检查平台分支和构建结果、访问地址及浏览器 Cookie，重启本地命令后重新打开 /design。 |

要调试嵌入画布，在项目地址末尾加上 `?embedded=1`，例如 `/design/projects/<id>?embedded=1`。本地壳默认不接管 `od:design-companion` 事件。首页提交提示词只创建项目，画布批注选择 **Send to AI** 后可复制提示词。展开文件抽屉和切换全屏仍由画布处理。

一个 Vite 进程同时服务壳、`/shell/App.ts` 和开发态 frame。修改 React 组件走 Fast Refresh，修改 `frame.html`、`frame.tsx` 或挂载入口会刷新顶层壳，重新建立一次性连接。修改后端需重启命令，修改平台源码还需在平台仓重跑构建。dev-runtime 要求 Vite 8，React 插件提供 Fast Refresh，两者仅是 tools-dev 的开发依赖。`build:shell` 仍用 Vite 7。这条路径直接加载源码和平台 dist，不能用来验证发布包注册或交付。

在 #9995 对齐依赖前，壳的 contracts 为 `0.1.0-alpha.5`，Design 为 `0.1.0-alpha.2`。如果启动时提示 `[od-dev-runtime] WARN: load`，且仅有上述版本差异、`negotiation.load` 为 true、`degraded` 和 `problems` 都为空，可继续使用。其他协商错误需要核对平台提交和构建结果。请保留本地检出，已发布的 alpha.3 不提供此入口依赖的接口。

启动时命令会创建一次性 PostgreSQL、唯一的合成 OIDC 到 AMR 身份映射和内存 AMR、Shelf 替身。平台提供临时签名密钥和 Motion 会话。浏览器 Cookie 只用于本机网关会话，挂载监听只接受验签通过的请求。本地 cloud-api 不使用终端的 OTLP、Sentry 或 Tracert 配置。无需配置 .env、真实账号或任何部署凭据。签名窗口约四小时，过期后重启。Ctrl+C 会移除临时容器和密钥，样例及其修改随之清空。画布预览使用项目文件，不覆盖独立私有预览票据、Pilot 或真实计费。

## 快速回归

在完成上述本地壳准备后，可用回环 OTLP 接收器验证样例写入和项目读取均无遥测外发。测试使用独立的临时 PostgreSQL 容器。

```sh
TEST_OD_PLATFORM_ROOT="$(cd ../od-platform && pwd)" pnpm --filter @open-design/cloud-api exec tsx --test tests/dev-platform.test.ts
```

独立 Web 回归如下。

```sh
pnpm --filter @open-design/web test tests/shell/ tests/router.test.ts tests/router.navigate.test.tsx tests/components/FileViewer.preview-base-scope-expiry.test.tsx
pnpm --filter @open-design/web build
```

运行独立版构建前请先用 Ctrl+C 停止前台开发服务，避免并发写入 Next.js 输出目录。
