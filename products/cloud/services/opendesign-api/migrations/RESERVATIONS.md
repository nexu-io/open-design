# OPEND-7301 外部 MCP 迁移预留

| 序号 | 实现方 | 文件名 | 用途 |
| --- | --- | --- | --- |
| 20261201000007 | 批注 | `20261201000007_design_comments_preview_and_review.sql` | 主干既有批注预览与待复核状态 |
| 20261201000008 | A | `20261201000008_design_mcp_credentials.sql` | 项目 PAT 摘要、原始绑定、修订、过期和撤销 |
| 20261201000009 | D1 | `20261201000009_design_mcp_requests.sql` | 请求唯一键、代次、回执和未决项目隔离 |
| 20261201000010 | F | `20261201000010_design_mcp_usage.sql` | 原空间外部写回成功记录，按项目和业务号去重，不计费 |
| 20261201000011 | 10-14 对账 | `20261201000011_design_mcp_quarantine.sql` | 失权写入的隔离、维护恢复凭证与结案记录 |
| 20261201000012 | Design 接入（#9994） | `20261201000012_design_platform_sessions.sql` | 挂载会话、工作区成员绑定与撤销 |
| 20261201000013 | Design 接入（#9994） | `20261201000013_design_platform_member_removals.sql` | 已确认移除的成员身份，防止滞后的成员信息建立新绑定 |
| 20261201000014 | 单仓双服务（SuperAgent 契约 ②） | `20261201000014_superagent_internal_support.sql` | Design 项目扩展字段（scenario/design_system_id/origin_source/exports_shelf_project_id）、版本 prompt、SuperAgent 幂等回执与导出索引 |
| 20261201000015 | 公开分享协作壳（路线 A-1） | `20261201000015_public_share_shell_and_legacy_redirects.sql` | `design_publications` 停用原因与旧分享链接映射、`design_project_comments` 增量序列/来源、`share_auth_transactions`/`share_auth_sessions` 独立分享域会话表 |
| 20261201000016 | OpenDesign | `20261201000016_normalize_legacy_blob_sha256.sql` | Normalize legacy Shelf digests in versions and publications |
| 20261229093100 | OpenDesign | `20261229093100_design_commit_inputs.sql` | Store the MCP input digest and resolved import path with the committed version |

Use a unique, increasing 14-digit UTC timestamp and a snake_case description for new SQL files.
Keep published SQL immutable. Run `atlas migrate hash --dir file://services/opendesign-api/migrations`
with Atlas v1.2.0 from the repository root and commit `atlas.sum`. The CLI recognizes the original
0001–0015 receipts and three historical aliases. Investigate unknown or missing receipts before
upgrading. Never skip DDL by renaming a draft or adding a placeholder.
