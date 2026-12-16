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
额外允许的回环来源用于下一节的壳联调，单跑独立版时可省略。

```sh
corepack enable
pnpm install --frozen-lockfile
OD_ALLOWED_ORIGINS=http://127.0.0.1:8410 pnpm tools-dev run web \
  --no-env-file --namespace cloud-design --daemon-port 8457 --web-port 8475
```

访问 http://127.0.0.1:8475 ，确认项目列表、项目打开与预览。保持服务运行。

## 在本地壳中加载

另开终端构建挂载包和工作台资源，启动只供本机使用的转发服务。

```sh
pnpm --filter @open-design/web build:shell
pnpm --filter @open-design/web shell:serve-local --port 8411 \
  --daemon-origin http://127.0.0.1:8457 --shell-origin http://127.0.0.1:8410
```

在 od-platform 的本地开发工作区完成以下配置。

1. 将本仓库生成的 `.tmp/od-platform-shell/product` 作为本地包引入，使组合文件所在目录可以解析
   `@opendesignai/design`。保留配套的 `frames` 目录，供上面的转发服务读取。
2. 令构建壳时的 `OD_COMPOSE` 指向内容为 `{"products":["@opendesignai/design"]}` 的本地组合文件。
   令网关的 `OD_REGISTRY_PATH` 指向下方本地注册表。按平台开发流程构建壳并启动本地网关，监听 `127.0.0.1:8410`。

   ```json
   {"products":[{"name":"design","serviceUrl":"http://127.0.0.1:8411"}],"home":"/design"}
   ```

3. 访问 http://127.0.0.1:8410/design ，检查项目导航、前进后退、切换语言、卸载重挂及相对资源预览。
   同时确认独立页仍可打开。默认壳路径对应 `/api/design`。自定义前缀需同步配置网关与构建时的
   `OD_SHELL_API_PREFIX`、`OD_SHELL_ASSET_PREFIX`，详见[壳接入说明](../apps/web/shell/README.md)。

壳会话不能代替 daemon 授权。本地转发服务仅限回环联调，不接共享环境。固定 Test 的隔离服务只允许合成项目，
使用独立入口和访问策略。此分支不自动启用共享服务。

## 快速回归

```sh
pnpm --filter @open-design/web test tests/shell/ tests/router.test.ts tests/router.navigate.test.tsx tests/components/FileViewer.preview-base-scope-expiry.test.tsx
pnpm --filter @open-design/web build
```

运行独立版构建前请先用 Ctrl+C 停止前台开发服务，避免并发写入 Next.js 输出目录。
