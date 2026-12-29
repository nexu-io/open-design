# HTML publishing with cloud MCP

Connect a Streamable HTTP client to the Studio MCP endpoint and sign in. Use the same account in the browser. Check that `tools/list` includes `opendesign_publish` with target `html_community`. Use a connection with project read and write access. Sign in through the client. Never request credentials or paste the upload URL into a conversation or tool arguments.

## Stage a file

1. Use a standalone UTF-8 HTML document or a ZIP. For a directory, package the contents as a ZIP with relative paths and an `index.html` entry. Include only the files intended for publication. Preserve subdirectories and exclude symbolic links.
2. Call `opendesign_publish` with the exact file size in bytes. For ZIPs, change `kind` to `zip` and supply the ZIP filename and byte count.

```json
{"target":"html_community","action":"prepare_upload","params":{"kind":"html","filename":"index.html","sizeBytes":1234}}
```

3. Check that the returned `uploadUrl` has the configured Studio origin. Use this private, single-use URL within five minutes. PUT the raw file with the returned `contentType` (`text/html` or `application/zip`). Send no Authorization header or cookies and do not follow redirects. Keep the URL out of shell history, logs and output. For example, pass the URL through standard input from the tool result.

```sh
printf 'url = "%s"\n' "$uploadUrl" | curl -q --silent --fail --config - --output /dev/null --write-out '%{http_code}' --header "Content-Type: $contentType" --upload-file "$file"
```

4. Continue only on HTTP 201. Use only `uploadId` in the next call. If transfer fails or expires, call `prepare_upload` again. If the connected client does not support temporary transfers, use Studio instead.

## Publish and manage the listing

Call the same tool with the returned upload ID. Set `params.submissionId` to update an existing work. The default is unlisted. Anyone with an available unlisted link can open it. Public listings may require moderation.

```json
{"target":"html_community","action":"publish","params":{"uploadId":"<uploadId>","title":"Garden","visibility":"unlisted"}}
```

For **publish**, **submit** and **withdraw**, show the returned `approvalUrl` to the user. Wait for the user to confirm in their signed-in Studio browser. Retry the identical call with the returned `approvalId` at the top level. A pending decision has `code=PUBLISH_APPROVAL_REQUIRED` and `applied=false`. Stop on decline. Changed or expired requests need fresh confirmation. After an uncertain response, check the account list or status before retrying.

Use `submission.id` from the publication result in subsequent calls. Submit requests public listing in Explore. Withdraw removes the listing and keeps the link unlisted. Check `visibility` and `moderationStatus` before reporting availability.

```json
{"target":"html_community","action":"list"}
{"target":"html_community","action":"status","params":{"submissionId":"<id>"}}
{"target":"html_community","action":"submit","params":{"submissionId":"<id>"}}
{"target":"html_community","action":"withdraw","params":{"submissionId":"<id>"}}
```
