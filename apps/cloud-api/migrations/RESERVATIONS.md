# OPEND-7301 外部 MCP 迁移预留

| 序号 | 实现方 | 文件名 | 用途 |
| --- | --- | --- | --- |
| 0007 | 批注 | `0007_design_comments_preview_and_review.sql` | 主干既有批注预览与待复核状态 |
| 0008 | A | `0008_design_mcp_credentials.sql` | 项目 PAT 摘要、原始绑定、修订、过期和撤销 |
| 0009 | D1 | `0009_design_mcp_requests.sql` | 请求唯一键、代次、回执和未决项目隔离 |
| 0010 | F | `0010_design_mcp_usage.sql` | 原空间外部写回成功记录，按项目和业务号去重，不计费 |
| 0011 | 10-14 对账 | `0011_design_mcp_quarantine.sql` | 失权写入的隔离、维护恢复凭证与结案记录 |
| 0012 | Design 接入（#9994） | `0012_design_platform_sessions.sql` | 挂载会话、工作区成员绑定与撤销 |
| 0013 | Design 接入（#9994） | `0013_design_platform_member_removals.sql` | 已确认移除的成员身份，防止滞后的成员信息建立新绑定 |

迁移以完整文件名登记，序号必须唯一。保留主干 0001–0007 的原始文件和历史。若目标库已运行旧草稿中的 MCP SQL，停止升级并单独核对历史和表结构，不能靠改名或占位 SQL 跳过 DDL。见[接口说明](../../../docs/external-mcp/interfaces.md)。
