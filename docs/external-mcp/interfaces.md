# 外部 MCP 写回接口 v1

OPEND-7301 域 5，契约 A 链路 10。基线为 `cloud/main` 的 `b293f515b3c57562d38479816e37fe4aa3e4baf0`。第 0 波只冻结类型与调用约定。没有路由、开关读取、DDL 或业务接线。四个工厂或入口桩均拒绝服务，既有写入口的兼容钩子尚为空且未调用。下文描述后续实现的验收条件，见[链路 10 用例](acceptance.md)。

## 四路分工与合并

下表以 `apps/cloud-api/` 为根，`C/` 表示其中的 `src/`。四路从同一冻结提交分支。公共 DTO 在 `packages/contracts/src/api/cloud-mcp.ts`，由包根仅导出类型。服务端共享类型在 `C/contracts/external-mcp.ts`。首波保持这两处不变，各路用假依赖测试。

| 路 | 独占文件 | 交给其他路的接口 |
| --- | --- | --- |
| A | `C/auth/mcp-credentials.ts`、`C/auth/integration.ts`、`C/runtime.ts`、迁移 0008、`tests/mcp-credentials.test.ts`、`tests/{foundation,session}.test.ts` | `createMcpCredentials` 及 `McpCredentials`，由 OIDC integration 提供可选的 `mcpCredentials`，不注入工具 |
| B | `C/write/{agent-snapshot,index}.ts`、`C/shelf/client.ts`、`C/auth/tools.ts`、`tests/{agent-snapshot,tools,write}.test.ts` | `commitSnapshot`、`AgentShelf.commitEntry`、共用 append 的事务内复核与登记，调用 D1 的检查点 |
| C1 | `C/mcp/{registry,http}.ts`、`C/app.ts`、`package.json`、仓根 `pnpm-lock.yaml`、`tests/mcp-{http,registry}.test.ts` | `createMcpRegistry`、`DesignRuntime.mcp?: McpEndpoint`、协议处理，缺少注入时拒绝，C1 不提供写处理器 |
| D1 | `C/write/{mcp-requests,http}.ts`、`C/db/mcp-*.ts`、迁移 0009、`tests/mcp-requests*.test.ts`、`tests/helpers/design-db.ts`、`tests/migrate.test.ts` | `createMcpRequests`、`guardOtherWrite`、可信回执校验、未决隔离与恢复。先用事务替身，B 合后验证所有写入口 |

[迁移预留](../../apps/cloud-api/migrations/RESERVATIONS.md)保留主干批注 0007，A 使用 `0008_design_mcp_credentials.sql`，D1 使用 `0009_design_mcp_requests.sql`，F 使用 `0010_design_mcp_usage.sql`。历史断言核对到 0010 的固定前缀及实际有序迁移集，保留旧部署回执。禁止运行占位 SQL。

- A 与 B 可分别合。C1 在 A 后核对注入，D1 在 A、B 后合。B 在共用 append 的项目锁内、依凭据复核后、任何旧回执查询前对普通写调用 `guardOtherWrite(tx, write)`。仅服务端专用快照走带 lease 的检查。B 不实现 D1 的函数。D1 要覆盖 HTTP 与内部写入，不能只在路由检查。
- E 在 A 后接管理路由 `C/auth/mcp-routes.ts`、项目页、`apps/daemon/src/cli.ts` 和命令模块。若需改挂载，等 C1 的 `app.ts` 合入后再接。UI 与 `od` 共用管理 API，支持 `--json` 和一次性安全交付。
- F 等 A、B、C1、D1 后，在 `C/mcp/handlers.ts` 和 `C/runtime.ts` 组装 `McpEndpoint`、三工具与用量，核对 CLI 对等能力。确认 D1 已替换空钩子并通过隔离回归，才允许 Test 开启。禁止缺依赖时退回普通写路径。F 在注册时提供完整的 `Required<McpHandlers>`，C1 的单测可只注入部分处理器。
- T 在 `apps/cloud-api/tests/external-mcp*.test.ts`、`apps/web/tests/` 和 `e2e/ui/` 写跨模块用例，E、F 后实跑。统一网关、OAuth、内置工具、媒体生成、部署另计。

## 凭据管理与连接

管理路径为 `/api/design/projects/{projectId}/mcp-tokens`。E 从可信会话与已选择的空间构造 `McpManagerContext`，校验 Origin 和空间选择冲突。A 调用 `browser(workspaceId)` 重取身份与当前成员，要求本人拥有项目，创建时按请求权限再查契约 A。查看、撤销仅针对原主体在该项目和空间的令牌，撤销不依赖旧 PAT 仍可写。禁止 PAT 自行管理令牌。

| 操作 | 请求和结果 |
| --- | --- |
| POST 集合 | `DesignMcpCreateTokenRequest` 的项目来自路径，正文仅 `{"scopes":["project.read","project.write"]}` 或只读的 `{"scopes":["project.read"]}`。返回 201 和 `{token,bearer}`，明文仅展示一次 |
| GET 集合 | `DesignMcpListTokensRequest` 仅有路径项目，返回 200 和 `{tokens}`。按 credentialId 查看元数据，不回显明文或摘要 |
| DELETE 集合下的 `/{credentialId}` | `DesignMcpRevokeTokenRequest` 的两个 ID 均来自路径，返回 200 和 `{token}`。重复撤销返回第一次 revokedAt，不重复递增修订 |

`DesignMcpToken` 仅含 credentialId、projectId、workspaceId、scopes 和 UTC ISO 8601 时间 createdAt、expiresAt、revokedAt（未撤销为 null）。Test 固定签发后 1 小时到期，不续期。A 只存高熵随机 PAT 的摘要和必要绑定。A 可先注入管理服务，E 和 F 共用同一 Test 开关与项目准入条件，开关关闭时两种入口均不挂载。撤销或权限变化使旧修订失效，重新入组必须重签。响应 no-store，禁止把 Bearer、Cookie、文件正文、私有预览票据或上游原始错误写入日志与审计。

C1 在预览域隔离后、浏览器选区前独立处理 Design Test 域的 `/mcp`。F 仅在 Test 显式配置 `DESIGN_EXTERNAL_MCP_ENABLED=true`、OIDC、合成项目准入及全部依赖齐备时注入 endpoint。关闭时不暴露 MCP 或管理能力。HTTPS 和可信 Host，存在 Origin 时须命中白名单，限制频率与请求体，响应 no-store。无状态 Streamable HTTP POST，协商协议版本，依次支持 initialize、notifications/initialized、tools/list、tools/call。请求返回 JSON，通知按协议返回 202 空响应，GET 和 DELETE 返回 405。无 OAuth 发现、会话授权、Cookie 或开发身份回退。

1. 每次请求由 A 的 `authenticate(bearer)` 按摘要找凭据，核验到期、撤销、修订、双用户、AMR 活跃成员、项目及空间。只在服务端传递 `McpSubject`，含 credentialId、credentialRevision、authUserId、appUserId、workspaceId、workspaceMemberId、projectId。
2. C1 为本请求创建注册表，按固定工具生成 `McpBinding`，source 和 credentialKind 均为 mcp。用 `integration.bindTool(binding, resolveCredential)`。A 的 resolver 每次按原 ID、空间和 kind 重读，失效返回 null，服务故障抛错。allows 和 allowsTool 限定原项目、成员、动作及工具，权限与当前 AMR、项目权限取交集。resolver 作为回调传递，不依赖 this。
3. `list()` 只列有处理器且 visible() 通过的工具，权限服务故障向上报错。`call(tool,args)` 校验名称与参数，即使未枚举也要 run() 重新鉴权，才将绑定、已验证输入、当次 grant 交给 F 的处理器。grant 不能跨阶段复用。C1 将工具名映射为 SDK 描述和 JSON Schema，未知工具按协议拒绝。

## 三工具与输入边界

| 工具 | 动作 | 严格输入 | 成功结果 |
| --- | --- | --- | --- |
| design_get_state | project.read | `{}` | `DesignMcpState`，projectId、entryPath、headRevision、currentVersionId（可为 null）、versionCount |
| design_read_entry | project.read | `{}` | `DesignMcpEntry`，projectId、versionId、revision、path、content |
| design_write_entry | project.write 并持有读权限 | `DesignMcpWriteInput`，四个必填字段见下 | `DesignMcpWriteResult`，projectId、原 requestId、versionId、revision、idempotentReplay |

F 从已授权元数据和 `getProjectPollingState` 读取一致的 Design 状态。只读当前已登记版本，将 manifest、入口和文件流固定到同一项目和 revision，核对大小、摘要与 UTF-8 后返回文本。没有当前版本返回 VERSION_NOT_FOUND。不能读取 Shelf 最新头、请求历史版本或直接执行上传内容。

```json
{"requestId":"d911f2c3-2eda-4a70-849d-e77a0d05d0e2","expectedRevision":"17","path":"index.html","content":"<p>chain-10</p>"}
```

C1 拒绝额外字段，B 再校验内容和真实入口。requestId 用小写标准 UUID v4，expectedRevision 是非负十进制字符串，除 0 外无前导零，范围不超过 PostgreSQL BIGINT。path 必须精确等于项目已有入口且在当前清单内，仅 HTML 或 Markdown（.html、.htm、.md、.markdown，扩展名忽略大小写）。拒绝绝对路径、空段、点段、反斜线、控制符和 URL。按 UTF-8 字节计，读写上限均为 262144，写入非空，拒绝无效 Unicode 和 NUL。不 trim、折叠换行或规范化 Unicode。禁止自报项目、主体、权限、source、shelfRevision、删除和 blob 引用。响应仅返回表中 DTO。

## 一次写回的顺序

以 Design 历史、headRevision、currentVersionId、预览为验收口径，同时独立记录 Shelf 实际头。以下各步均须失败即停。撤权通知可提前取消队列，不能替代实时复核。

1. **C1 → F → B**。通过 authenticate 和 run 后，F 调用 `commitSnapshot(deps,binding,input)`。B 固定输入副本，校验写绑定，使用原 resolver 和 bindTool 再验权，确保服务端直接调用也不能跳过。事务复核沿用 `auth/tools.ts` 的 check 和 `adaptContractAAuthorizer`，通过 tx 读取资源。不得把外部回执交给 writeback 或先做普通 snapshot 再补 agent-changes。
2. **B → D1**。D1 的 `claim(binding,input)` 在独立短事务持久化原绑定、摘要、基线、状态和代次。请求记录只由 D1 持有，B 传原始业务号，D1 返回给 B 的 lease.key 用于 PG 与 Shelf。相同键已完成时严查绑定与载荷，返回前再验原权限，命中只读原回执。首次 acquired 或合法接管 recovering 才返回 lease。先落持久化的项目写保护，再允许任何外部副作用，进程死亡或主事务回滚不能造成隔离空窗。
3. **B 的 append 事务**。统一锁顺序为项目行 → 请求行 → 最终 PAT 行。短事务需要多行时也遵循此顺序，撤销仅锁 PAT，设有限等待。锁项目后按 tx 重取项目并检查原空间、原成员、所有者、editable、writable 和项目未删除。D1 的 `assertWritable(tx,projectId,lease)` 排除其他未决写，`assertHeld(tx,lease)` 核对原请求、代次和有效期。核对入口、清单、基线及已登记结果，不走普通 append 按 requestId 或 revision 直接返回旧行的捷径。
4. **B → Shelf**。只用锁定行的 shelf_project_id 和原 baseRevision。AgentShelf.commitEntry 序列化一个内联 put，禁止预上传或隐式重试。紧邻实际 POST 调用并等待 beforePost，在其中再次 assertHeld、复核原 PAT、AMR 成员和项目写权限，最后检查有效期。发生撤权、过期、服务不可用或代次失效都不得派发。回执的 `revision` 必须恰为基线加一。显式返回的 `projectId` 必须与锁定的物理项目一致。Shelf 的 `CommitResult`（amr-shelf b0e3a001）省略此字段时，必须先验证 `files`，才能采用本次 POST 路径绑定的项目。仅返回版本号时拒绝。
   - 只要回执含 `files`，就逐项校验整棵项目文件树的元数据。入口必须唯一，路径、UTF-8 字节数和 SHA-256 均须匹配本次提交。项目可包含其他目录和其他扩展名的文件。
   - 每条路径都须相对项目根目录，用斜线分段。拒绝绝对路径、盘符或 URL 前缀、反斜线、控制字符、无效 Unicode、空白段、空段、`.` 和 `..` 段。路径不能重复，文件不能同时充当目录。不得规范化后再接受。
   - 回执通过后按该 revision 分页 listFiles，逐页核对 revision，并独立验证入口摘要与长度。回执异常时即使后续清单正确也不能登记。
5. **B → A → D1 → F**。发布前再验 AMR 与锁定项目，在同一 tx 复核代次并调用 `lockForPublication(tx,binding)`，A 锁原 PAT 行、比对全部绑定、scope、修订、撤销与实际时钟（等待后用 clock_timestamp()，不能依赖事务开始时间）。撤销先持锁则登记失败，登记先持锁且通过复核则撤销等待该事务结束。插入唯一 source=agent 版本，记原 appUserId、memberId，推进 head/currentVersionId。首次登记的 result 含原业务号且 idempotentReplay=false。D1 的 `complete(tx,lease,result)` 和 F 的 `recordSuccess(tx,binding,result)` 与版本同事务提交，任一失败都回滚。提交确认后才能返回成功。纯写回仅记原空间一次成功，不发 Pilot grant、不扣模型费。
6. **浏览器**。干净页沿用已有 /state 轮询，按已登记 versionId 取清单和预览。脏稿提示远端变化并保留本地编辑。历史预览和已发布分享保持原版。当前可见页轮询间隔为 2500 ms，实际刷新耗时另记。

## 业务键、状态与故障

- 客户端首次写前生成并保存 requestId。断线、换连接、进程、JSON-RPC id 或追踪号均沿用原值。D1 用 `mcp-v1-` 加 `SHA256(JSON.stringify(["v1",projectId,requestId]))` 作为 key，写入版本 request_id 和 Shelf Idempotency-Key。摘要均为 UTF-8 的小写十六进制 SHA-256。payloadSha256 对 `JSON.stringify(["design_write_entry",expectedRevision,path,content])` 计算。只存摘要与必要元数据，不存正文。其他写入口拒绝保留前缀。
- 测试向量使用上文 JSON 和项目 ID `project-10`。预期 key 为 `mcp-v1-bd9a5b438caca3f2432134504aff188486c6c6d13c1393541545b669f99084cb`，payloadSha256 为 `64a93a42ec45cd3c3f5508843a8a515e7d4d92e1bd62f980b6f7e7ab13419409`。
- 项目和 key 唯一。先验权再查重，逐项比对原 McpWriteBinding（含原凭据修订、双用户、空间和原成员）、基线及摘要。已授权但异主体、异参同键返回 REQUEST_CONFLICT，不透露旧结果。重放命中 completed 时只将 idempotentReplay 设为 true，即使项目头后来推进也不重复提交、登记或记账。新键旧基线返回 REVISION_CONFLICT，重读并重新编辑后才生成新键。
- 活跃持有者返回 PROJECT_BUSY 和 retryAfterMs。lease 的 expiresAt 属于执行代次，与 PAT 到期独立。失联后用数据库时间和条件更新递增 generation，旧代次禁止派发、完成、覆盖失败或解锁。不得仅因租约超时认定旧 POST 没有发生。短事务与 append 都检查项目行，未决状态须对后续写可见。即使 MCP 开关已关闭，也要保留隔离。
- B 捕获失败并在主事务退出后调用 `fail(lease,evidence)`。D1 另开事务先检查 PG 是否已完成，不覆盖成功。仅确定未写（含确认未派发）记 not_applied，可释放项目保护，保留键与绑定。未知、丢响应、回执异常记 unknown，已核实 Shelf 成功则记 committed 和 shelfRevision。保留失败原因及两端观测，暂时无法查头标记未知，禁止猜测。即使 fail 自身失败，claim 留下的保护仍须阻断其他写。
- PG 提交结果不明先查原记录。无登记且原身份仍授权、原基线未变、可以证实仍在 Shelf 幂等保护期且无后继版本时，才可 recovering，用原键、原载荷恢复原回执并核验，登记一次。若未核实真实 TTL 和回执能力、结果不明或已过期，保持 RECONCILIATION_REQUIRED，超出重试窗口也保留防重标记，不依赖默认一天的缓存。
- Shelf 已收到提交后才撤权或过期时，若最终复核拒绝，回滚 PG 登记，独立隔离并告警，不能由失权主体补登、重新提交或自动回滚。**该竞态必须记录 Design 与 Shelf 两端状态，存在差异不能算通过。** 远程 AMR 最终检查与本地提交之间仍有窗口，当前没有跨服务撤权屏障。若登记已先完成，记录真实顺序，拒绝后续调用与重放。
- `guardOtherWrite` 由 D1 在原事务中复用无 lease 的 assertWritable，覆盖手动、visual、restore、内部 writeback 和 agent-changes。禁止用换号、只换 revision 或伪造 source 登记未决头。D1 盘点合法调用方，agent 回执须有服务端可验证来源，单凭 HTTP 参数或 manifest 不能证明归属。对 Fork、分享、导出、预览、移动及挂载校验只用已登记版本，无法保证时拒绝。D1 给出人工只读对账与受控恢复步骤，禁止自动解封。

## 错误映射

A、B、D1 可抛既有 DesignAccessError、CloudError 或 `ExternalMcpError`。C1 和 E 映射为 `DesignMcpFailure`，仅传安全 message、code、retryable 和适用的 retryAfterMs，禁止直接透传 details。以下 HTTP 状态适用于管理 API 和传输层拒绝。无效 Bearer 在协议执行前返回 401 与 Bearer challenge。已认证的工具业务失败用 JSON-RPC 成功信封内的 `result.isError=true`，将失败 DTO 放入 structuredContent 并提供等价文本。成功同样用 structuredContent 和文本。协议版本、解析、未知方法和未知工具按 SDK 协议错误处理。

| HTTP | code | 重试规则 |
| --- | --- | --- |
| 400 | INVALID_ARGUMENT | 修正格式或字段，不能沿用已占用键改参 |
| 401 | UNAUTHORIZED | 缺失、过期、撤销、轮换或原身份不符，停止重放 |
| 403 | FORBIDDEN、WORKSPACE_FORBIDDEN、INSUFFICIENT_SCOPE | 项目不可写、原成员失效或作用域不足，停止 |
| 404 | PROJECT_NOT_FOUND、VERSION_NOT_FOUND、NOT_FOUND | 资源不可见、没有当前版本或缺少入口，不泄漏其他项目 |
| 409 | REVISION_CONFLICT | 基线变化，重新读取并合并后新建请求 |
| 409 | REQUEST_CONFLICT | 同键异参、异绑定或保留键冲突，不能拿新键绕过未决写 |
| 409 | RECONCILIATION_REQUIRED | 结果不明或两端不一致，停止自动重试，隔离核对 |
| 410 | REVISION_GC_PURGED | 已确认回收，禁止退回最新物理版本 |
| 413 | PAYLOAD_TOO_LARGE | 减小输入，不转 blob |
| 423 | PROJECT_BUSY | retryable=true，保留 retryAfterMs，原键退避 |
| 429 | QUOTA_EXCEEDED | 限流时 retryable=true，按 retryAfterMs 退避 |
| 503 | AUTH_UNAVAILABLE、SHELF_UNAVAILABLE、SERVICE_UNAVAILABLE | 权限未知时拒绝。仅确认安全时 retryable=true，原键退避，疑似已提交转未决 |

未注明可重试的错误默认 retryable=false。通用 CONFLICT 按已核实的基线或键冲突原因分类，不能确定时不得把未决提交归为安全失败。审计以 source、tool、appUserId、workspaceId、workspaceMemberId、projectId、requestId、versionId、outcome 关联。成功按项目与业务键去重，失败和重试另计，不给外部返回审计行。
