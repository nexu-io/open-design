# OpenDesign Next 桌面 Beta 发布

仅发布 GitHub 预发布版。工作流不写更新源、不改 Latest、不发通知。合入 `next` 不会发布。以下涉及生产的操作仅限发布人取得主人和公司所需批准后执行。工作流的两次人工审批也不能省略。

## 首次启用

1. 管理员限制 `next-beta-publish` 分支只允许指定发布人快进推送，禁止强推、删除和其他写入。标签规则禁止修改和删除 `desktop-next-v*`，不限制创建，不加绕过。限制有权修改草稿的人。审批到公开期间只允许下文指定的建标签操作，禁止手工改附件、正文、环境或保护规则。
2. 管理员预先准备 `next-beta-publish-signing` 和 `next-beta-publish` 两个环境。各自设置独立审核人、禁止自批、禁止管理员绕过，选定分支策略只能有一条，类型为 branch，精确匹配 `next-beta-publish`。工作流在建草稿前读取两套保护规则，每次签名和公开时复查相应环境。不要放宽演练环境的分支规则。
3. 签名管理员核实 `packaging/rehearsal/public.json` 中所选平台的 `appleTeamId` 或 `windowsPublisher` 已通过评审。工作流从本次提交读取清单和签名身份，两个签名作业都用 `packaging/rehearsal/label.mjs` 在「关于」窗口写入「测试版 · Beta」。CI 验证文案不含 rehearsal，客户端不向页面添加测试版横幅。参考 [签名演练及验签步骤](../rehearsal/README.md)。苹果作业仅引用四个组织凭据 `APPLE_SIGNING_CERTIFICATE_BASE64`、`APPLE_SIGNING_CERTIFICATE_PASSWORD`、`APPLE_ID` 和 `APPLE_APP_SPECIFIC_PASSWORD`。Windows 作业仅引用新签名环境中的 `NEXT_BETA_CERTUM_EMAIL` 和 `NEXT_BETA_CERTUM_OTP`，由凭据管理员配置。公开环境不需要签名凭据。任何私钥、口令、登录响应和带签名的下载地址都不得进仓库或日志。
4. 内置 `GITHUB_TOKEN` 只负责管理 Release 和核验标签。GitHub 只向有推送权限的调用方展示草稿，故涉及草稿的作业使用 `contents: write`。读取环境保护规则的作业另用 `actions: read`。不使用个人令牌，不保留检出凭据。首次上线前确认仓库允许将已发布版本转回草稿，特别检查不可变发布策略。

GitHub 在[创建](https://docs.github.com/en/rest/releases/releases#create-a-release)和[更新](https://docs.github.com/en/rest/releases/releases#update-a-release) Release 时检查目标提交相对默认分支的工作流变更。内置令牌无法取得修改工作流的权限。两个请求都省略 `target_commitish`，草稿沿用默认分支，更新保留原目标。实际构建提交由正文和发布人提前创建的标签共同确认。

## 每一版

发布人通过 PR 把本目录的 `beta.json` 改成下面的形式。初始 `{}` 会在访问发布 API 前失败。只发苹果用 `["apple"]`，包含 Apple 芯片和 Intel。只发 Windows 用 `["windows"]`，生成 x64 NSIS 安装器。选择两个平台时缺任何一个都不能公开。若 Windows 尚未就绪，先用苹果单独发版，之后用新版本补发 Windows。版本必须是没有前导零的 `X.Y.Z-beta.N`，每段最多六位。安装包名、清单和 tag 都由代码生成。

```json
{"version":"1.0.0-beta.1","platforms":["apple","windows"]}
```

发布人同时审阅本目录的 `NOTES.md`，确认说明与所选安装包一致。工作流从事件提交读取说明，缺失或空白时在创建草稿前停止。正文在说明后空一行，附完整提交和运行编号。

授权发布人等清单、说明和签名相关 PR 合入 `next`，确认该提交的测试和真实签名演练结果。以下命令在仓库根目录的 Bash 会话中执行。先记录原 Latest，逐字核对完整提交、清单、签名身份和批准记录。

```bash
set -euo pipefail
repo=nexu-io/open-design
git fetch origin refs/heads/next
sha=$(git rev-parse FETCH_HEAD)
echo "$sha"
git show "$sha:packaging/release/beta.json"
notes=$(git show "$sha:packaging/release/NOTES.md" | jq -Rrs 'sub("\\s+$"; "")')
test -n "$notes"
printf '%s\n' "$notes"
git show "$sha:packaging/rehearsal/public.json" | jq '{appleTeamId, windowsPublisher}'
tag=desktop-next-v$(git show "$sha:packaging/release/beta.json" | jq -er .version)
latest=$(gh api "repos/$repo/releases/latest" --jq .id)
```

仅选择了 Windows 时需要查询 OpenTV 队列，推送前和批准签名前都要确认 Certum 签名错峰。只发苹果时跳过此步。

```bash
gh run list -R nexu-io/opentv --workflow desktop-candidate.yml --limit 10
```

仅在上述 SHA 获批且核对一致后推一次。默认分支没有该工作流，故使用专用分支。首次执行下方推送会在远端创建 `next-beta-publish` 并立即触发发布流程，无需预建分支。之后只能快进。所有作业在分配机器前拒绝重跑，检出后拒绝不在 `origin/next` 历史中的提交。

```bash
git push origin "$sha:refs/heads/next-beta-publish"
gh run list -R "$repo" --branch next-beta-publish --commit "$sha" --limit 5
```

- **草稿**。工作流先拒绝同名 tag、公开版或草稿，再预留一个空草稿给并行签名机。草稿绑定本次运行、SHA 和 tag。只有具有写权限的人能看到草稿及附件。
- **签名审批**。签名审核人在 Actions 的 Review deployments 核对完整 SHA、运行编号、attempt 1、目标平台和所选签名身份，批准 `next-beta-publish-signing`。托管机使用锁定依赖构建，临时注入清单版本，复用演练的 Developer ID、公证、装订、Gatekeeper 或 Certum、NSIS、安装与卸载检查。清理签名会话后，直接向指定草稿 ID 上传最终 ZIP 或 EXE，核对服务端返回的大小与 SHA-256。没有明文 Actions 附件，也不保存签名机之间共享的解密私钥。原演练流程仍对 Actions 附件做 CMS 加密。若沿用加密附件中转，需额外安排接收人解密、重新验签和上传，或让另一台机器持有解密私钥，故这里选择直传。
- **公开前核对**。组装作业按签名机输出的附件编号、文件名、大小和摘要逐个下载复核，上传 `SHA256SUMS`。发布审核人从运行摘要取得草稿 ID 和 SHA-256，核对下列结果、用户说明和平台验签记录。此时先不要点击环境批准。

```bash
read -r -p '本轮草稿 ID ' draft
read -r -p '本轮 Actions 运行编号 ' run
[[ $draft =~ ^[1-9][0-9]*$ && $run =~ ^[1-9][0-9]*$ ]]
body=$(printf '%s\n\nOpenDesign desktop beta · %s · run %s' "$notes" "$sha" "$run")
gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "$sha" \
  '.head_sha == $sha and .head_branch == "next-beta-publish" and .run_attempt == 1'
gh api "repos/$repo/releases/$draft" | jq -e --arg tag "$tag" --arg body "$body" \
  'select(.draft and .prerelease and .tag_name == $tag and .body == $body) |
   {tag_name,body,assets:[.assets[]|{id,name,size,digest}]}'
```

### 第二次批准后、点击公开环境批准前建标签

**取得本次公开的第二次授权后**，由指定发布人使用已获授权的 `open-design-crew` GitHub App 身份，在本次运行的 `GITHUB_SHA` 上创建轻量标签。只在已由该应用提供认证的受控会话执行，需有 Contents 和 Workflows 写权限。不得用个人身份替代，不向工作流传入应用凭据。标签会立即公开，建草稿前或签名中都不要提前创建。

```bash
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ && $sha =~ ^[a-f0-9]{40}$ ]]
test -n "${GH_TOKEN:-}"
gh api --method POST "repos/$repo/git/refs" -f ref="refs/tags/$tag" -f sha="$sha" \
  --jq '{ref,object}'
git ls-remote --exit-code --tags origin "refs/tags/$tag" "refs/tags/$tag^{}" | \
  awk -v sha="$sha" '$1 == sha { found=1 } END { exit !found }'
```

若已存在同名标签、创建失败或指向错误，停止并拒绝本轮公开，禁止改删标签。通过新 PR 换下一个版本号，重新推送并审批。

**公开审批**。审核人独立核对远端标签所指完整 SHA 后，才在 Actions 中批准 `next-beta-publish`。工作流重新下载并核对全部文件和正文，检查标签存在且指向本次提交，附注标签先解引用。通过后按草稿 ID 仅更新 `draft=false`、`prerelease=true` 和 `make_latest="false"`，公开后复核标签和正文。

工作流自动比对公开前后的 Latest ID，若不一致会报错，此时新版本可能已经公开。发布人还需核对 Release、原 Latest、标签和实际下载。先在干净临时目录中验证校验文件与审批摘要一致，再校验安装包。macOS 可用 `shasum -a 256 -c SHA256SUMS`。实际安装仍需按演练手册验证系统签名、首次启动及与旧客户端共存。

```bash
gh api "repos/$repo/releases/tags/$tag" | jq -e --argjson id "$draft" --arg body "$body" \
  '.id == $id and .prerelease and (.draft | not) and .body == $body'
test "$(gh api "repos/$repo/releases/latest" --jq .id)" = "$latest"
git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}"
work=$(mktemp -d "${TMPDIR:-/tmp}/desktop-beta.XXXXXXXX")
gh release download "$tag" -R "$repo" --dir "$work"
cat "$work/SHA256SUMS"
(cd "$work" && sha256sum -c SHA256SUMS)
```

## 中止、重试和撤下

- macOS 托管机约 15 分钟未分配可能被取消。拒绝审批或任一作业失败时先查运行、草稿和标签状态，保留失败步骤及脱敏证据。不要点 Re-run，不要覆盖残留草稿或移动标签。通过新的清单 PR 递增 Beta 版本，用新的 `next` 提交重新推送和审批。半成品留在草稿中，按授权单独处理。若发布请求超时或发布后检查失败，先查是否已经公开。
- Certum 登录失败不得连续重试，不记录 ssign 原始报错。会话清理失败按凭据事件处理。公证拒绝时只在受控机器查对应提交的 Apple 诊断，修复后走新提交。
- **撤下需另行批准**。由有写权限的发布人核对原运行摘要中的 ID、版本和 SHA，在上述会话中将该预发布版转回草稿。以下命令保留标签和附件，工作流不会自动执行。若仓库禁止转回，停止并交管理员处理。已下载的副本无法收回，需另行通知受影响用户。

```bash
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ ]]
gh api "repos/$repo/releases/$draft" | jq -e --arg tag "$tag" --arg body "$body" \
  '.tag_name == $tag and .body == $body and .prerelease and (.draft | not) and (.immutable != true)'
printf '%s' '{"draft":true,"prerelease":true,"make_latest":"false"}' | \
  gh api --method PATCH "repos/$repo/releases/$draft" -H 'Content-Type: application/json' --input - --jq '{id,draft,prerelease}'
gh api "repos/$repo/releases/$draft" | jq -e '.draft and .prerelease'
curl -sS -o /dev/null -w '%{http_code}\n' "https://api.github.com/repos/$repo/releases/tags/$tag"
```

最后一条从未登录视角应返回 404。同时核对原安装包链接不可再下载，且原 Latest 未改变。GitHub 未提供绑定附件集合与发布操作的原子事务，审批至发布期间必须冻结其他写入。工作流在公开前后均比对附件记录。

### 清理失败运行留下的草稿

发布人先确认运行已结束，按已审批的版本和提交查找草稿，核对正文中的运行编号和附件。已公开后撤下的版本保留，不按失败草稿处理。

```bash
gh api --paginate "repos/$repo/releases?per_page=100" | jq --arg tag "$tag" --arg sha "$sha" \
  '.[] | select(.draft and .tag_name == $tag and (.body | contains("OpenDesign desktop beta · " + $sha + " · run "))) | {id,body,assets:[.assets[].name]}'
```

**删除草稿及其附件须单独获批。** 冻结其他写入，核对没有对应标签，再按批准的草稿 ID 和运行编号执行。工作流不自动清理。

```bash
read -r -p '获批清理的草稿 ID ' stale
read -r -p '对应的失败运行编号 ' run
[[ $stale =~ ^[1-9][0-9]*$ && $run =~ ^[1-9][0-9]*$ ]]
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ ]]
refs=$(git ls-remote --tags origin "refs/tags/$tag")
test -z "$refs"
gh api "repos/$repo/releases/$stale" | jq -e --arg tag "$tag" --arg sha "$sha" --arg run "$run" --arg notes "$notes" \
  '.draft and .prerelease and .tag_name == $tag and .author.login == "github-actions[bot]" and
   .body == ($notes + "\n\nOpenDesign desktop beta · " + $sha + " · run " + $run)'
gh api --method DELETE "repos/$repo/releases/$stale"
```

## 复用范围和旧版隔离

对照 [OpenTV c88fa568 的发版手册](https://github.com/nexu-io/opentv/blob/c88fa56892e81dfad7e0ec1877b14b836327971f/docs/releasing-desktop.md) 第 3 节和故障手册、`desktop-candidate.yml`、`desktop-release.yml`、`desktop-rehearsal.yml`、`release-sync.yml` 及其签名和发布脚本。

| 沿用 | 本仓调整 |
| --- | --- |
| 原生架构矩阵、锁定依赖、构建时注入版本、独立签名会话、签后验签 | 复用本仓 `packaging/rehearsal`，保留签名审批。Mac 首版发已签名、公证和装订的 app ZIP。OpenTV 的 DMG 路径依赖 electron-builder、镜像签名、提交镜像公证及两层装订。现有脚本在 ZIP 生成后即清理钥匙串，另包 DMG 无法继承镜像签名。 |
| 严格 tag、检查同名草稿、完整文件清单、SHA-256、审批后核验、预发布不动 Latest | 使用 `desktop-next-vX.Y.Z-beta.N`，直传私有草稿。无需推版本 tag 触发，不搬自动重跑、升级演练、分批更新、R2 同步、更新元数据或发卡。 |

核查基线为 Open Design `main@9b62052db1` 的 56 个工作流和 `next@e289a1a1a6` 的 3 个工作流。两边 `push.tags`、不限制分支的 `push`、`create` 和 `release` 事件均为 **零**。全部现有 push 分支匹配规则如下，部分另有路径过滤。

| 分支 | 工作流文件（省略 .yml） |
| --- | --- |
| main | bake-plugin-previews、cache-maintenance、catalog-publish、dsh-bootstrap-publish、visual-baseline、whats-new-publish |
| release/** | bake-plugin-previews-release、notify-release-feishu |
| next | next-ci、next-internal |
| next-beta-rehearsal | next-signing |

内置 `GITHUB_TOKEN` 的 Release 操作也不会派生普通工作流。发版前若基线有变化，重新检查两个分支的事件和匹配规则。旧版 [updater/config.ts](https://github.com/nexu-io/open-design/blob/9b62052db1238c0566b7087552e494636193cb7a/apps/desktop/src/main/updater/config.ts#L117-L119) 默认从 `https://releases.open-design.ai/<channel>/latest/metadata.json` 取更新地址，可被 `OD_UPDATE_METADATA_URL` 显式覆盖。[updater.ts](https://github.com/nexu-io/open-design/blob/9b62052db1238c0566b7087552e494636193cb7a/apps/desktop/src/main/updater.ts#L823) 读取该地址，默认不查询 GitHub Releases。
