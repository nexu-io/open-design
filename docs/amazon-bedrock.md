# Amazon Bedrock for OpenDesign

Choose **API Key → Amazon Bedrock** during onboarding or select **Amazon Bedrock** in the BYOK settings. Use **Quick fill provider** for Runtime or Mantle, change the AWS Region in the base URL if needed and choose a model. **Fetch models** queries the account. Enter the exact model manually if catalog access is restricted. **Test** calls the model and can incur charges.

- Runtime uses `https://bedrock-runtime.us-east-1.amazonaws.com`.
- Mantle uses `https://bedrock-mantle.us-east-1.api.aws`. To use its OpenAI namespace, append `/openai/v1`.

## Credentials

A Bedrock API key goes into the existing local BYOK key field. The browser stores it on this device and sends it to the daemon with the request. Use a trusted local installation or a protected connection and daemon. Use a Bedrock key here, never an AWS access key pair.

For IAM, leave the field empty and start a trusted daemon with `OD_BEDROCK_IAM=1`. Set up its AWS credential chain with an AWS profile, workload role or AWS credential environment variables. Enable this only if everyone who can use that daemon may consume its AWS permissions and budget. Without that setting, an empty key cannot start a Bedrock run.

## Models and APIs

The examples below use `us-east-1`. Choose a model your account can invoke in the selected region. The prefix picks the API and is removed before the request. Keep the remaining ID intact, including any inference profile prefix or version suffix.

| Service | API | Model setting |
| --- | --- | --- |
| Runtime | InvokeModel / InvokeModelWithResponseStream | `invoke/us.anthropic.claude-haiku-4-5-20251001-v1:0` |
| Runtime | Converse / ConverseStream | `converse/us.amazon.nova-lite-v1:0` |
| Runtime | Chat Completions | `chat/openai.gpt-oss-20b-1:0` |
| Runtime | Responses | `responses/us.openai.gpt-5.4` |
| Runtime | Messages | `messages/us.anthropic.claude-haiku-4-5-20251001-v1:0` |
| Mantle | Chat Completions | `chat/openai.gpt-oss-20b` |
| Mantle | Responses | `responses/openai.gpt-oss-20b` |
| Mantle | Messages | `messages/anthropic.claude-haiku-4-5` |

For image input on Chat Completions or Responses, try `us.openai.gpt-5.4` on Runtime or `openai.gpt-5.4` on Mantle. Keep the API prefix in the model field. Mantle automatically uses `/openai/v1` for hosted GPT-5 and GPT-6 models. GPT-OSS uses `/v1` on Mantle and accepts text only.

InvokeModel supports Claude and Amazon Nova request bodies. Use Converse for other compatible model families. Streaming uses AWS event streams for InvokeModel and Converse and server-sent events for the other APIs. Model support for tools and image input varies. The adapter sends inline PNG, JPEG, GIF or WebP images without fetching external URLs. Audio and bidirectional speech are outside this integration.

The server builds the regional AWS hostname, rejects redirects and signs requests with the `bedrock` or `bedrock-mantle` service name in IAM mode. API key mode uses a bearer token except for Messages, which uses `x-api-key`. Responses requests set `store` to `false`.

OpenCode handles tool execution. The daemon gives each Bedrock run a temporary bearer token and a loopback Chat Completions endpoint restricted to that run's model. The relay closes on child exit, canceled launch or spawn failure. The launcher excludes AWS environment variables from that child's environment. The process still runs with the operating system permissions of the current user.

Conversation context, images, and tool definitions and results can reach the configured model. A run can also include a title request. Memory extraction follows the configured provider when enabled. Design finalization and conversation handoff can send the relevant transcript and artifact context. Use project data only with the appropriate permission.

## Headless use

Follow the [REST prerequisites](headless-byok.md). For `POST /api/runs` set `agentId` to `byok-opencode`, `model` to a setting from the table and `byokProvider.protocol` to `bedrock`. Set `byokProvider.baseUrl` to the AWS service URL and pass the key in `byokProvider.apiKey`, or use an empty string with daemon IAM enabled.

The CLI reads the key from a named environment variable. Use an actual project ID for `PROJECT_ID`.

```sh
od run start --project "$PROJECT_ID" --agent byok-opencode \
  --byok-protocol bedrock --byok-key-env AWS_BEARER_TOKEN_BEDROCK \
  --byok-base-url https://bedrock-mantle.us-east-1.api.aws \
  --model messages/anthropic.claude-haiku-4-5 --prompt-file - --json
```

For IAM replace `--byok-key-env AWS_BEARER_TOKEN_BEDROCK` with `--byok-keyless`. Use `--byok-protocol bedrock` with the same credential flags for `od project handoff`, which takes `--base-url` for its endpoint. Design export uses `POST /api/projects/:id/finalize/bedrock` and the selected model. The existing OpenCode installation remains required for chat.

## Verification

```sh
pnpm --filter @open-design/daemon test tests/bedrock tests/runtimes/bedrock.test.ts tests/runtimes/byok-opencode.test.ts
pnpm --filter @open-design/web test tests/state/config.test.ts tests/components/SettingsDialog.execution.test.tsx
```

The following optional, billable test uses the run-scoped relay with synthetic input in `us-east-1`. Set `AWS_BEARER_TOKEN_BEDROCK` in the environment or unset the token and enable IAM for the test process.

```sh
BEDROCK_TEST_SURFACE=runtime-converse BEDROCK_TEST_STREAM=1 \
  BEDROCK_TEST_MODEL=us.amazon.nova-lite-v1:0 \
  node --import tsx apps/daemon/tests/bedrock/smoke.ts
```

Use `runtime` or `mantle` followed by a hyphen and the API prefix. The model variable takes the ID without the prefix. Set `BEDROCK_TEST_STREAM=0` for a regular response. Optional `BEDROCK_TEST_MODE` values are `tool` for a tool proposal without execution, `image` for a synthetic blue PNG and `list` for catalog lookup.
