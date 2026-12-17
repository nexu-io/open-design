# OPEND-7301 外部 MCP 迁移预留

| 序号 | 实现方 | 文件名 | 用途 |
| --- | --- | --- | --- |
| 0007 | A | `0007_design_mcp_credentials.sql` | 项目 PAT 摘要、原始绑定、修订、过期和撤销 |
| 0008 | D1 | `0008_design_mcp_requests.sql` | 请求唯一键、代次、回执和未决项目隔离 |
| 0009 | F | `0009_design_mcp_usage.sql` | 原空间外部写回成功记录，按项目和业务号去重，不计费 |

第 0 波不创建 SQL 文件。`src/db/migrate.ts` 按文件名写迁移历史，已登记的占位 SQL 会使后续 DDL 被跳过。A 先合，D1 在 A 后核对文件名及历史断言，不能复用或重命名已应用的序号。并行修改约定见 [接口说明](../../../docs/external-mcp/interfaces.md)。
