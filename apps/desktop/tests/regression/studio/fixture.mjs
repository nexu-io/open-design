import { createServer } from "node:http";
import { once } from "node:events";
import { nativeImage } from "electron";

// Only synthetic media and identities. No forwarding to an upstream API.
export const state = {
  user: "Amber",
  workspace: "North",
  expired: true,
  counts: { image: 0, video: 0 },
  projects: [],
  jobs: [],
  assets: [],
};
const models = ["image", "video"].map((modality, i) => {
  const modelId = i ? "seedance-1-5-pro" : "gpt-image-1";
  return {
    id: "opendesign:" + modelId,
    provider: "opendesign",
    modelId,
    label: i ? "Studio Video" : "GPT Image",
    modality,
    source: "live",
    mode: "text-to-" + modality,
  };
});
const bitmap = Buffer.alloc(240 * 160 * 4);
for (let y = 0; y < 160; y++)
  for (let x = 0; x < 240; x++) {
    const sun = (x - 150) ** 2 + (y - 68) ** 2 < 34 ** 2;
    bitmap.writeUInt32BE(
      y > 105 + Math.sin(x / 30) * 12 ? 0x886833ff : sun ? 0x87faffff : 0x5541edff,
      (y * 240 + x) * 4,
    );
  }
export const png = nativeImage.createFromBitmap(bitmap, { width: 240, height: 160 }).toPNG();
export async function start(port) {
  const server = createServer(async (req, res) => {
    const url = req.url.split("?")[0];
    const send = (data) =>
      res
        .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify(data));
    if (url.includes("/assets/picture/") || url.includes("/assets/coral/"))
      return res
        .writeHead(200, {
          "content-type": "image/png",
          "content-length": png.length,
          ...(req.url.includes("download")
            ? { "content-disposition": 'attachment; filename="sun.png"' }
            : {}),
        })
        .end(png);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {}
    const args = body.arguments ?? {},
      action = args.action;
    if (url.endsWith("/projects") && req.method === "POST") {
      const id = state.projects.length
        ? "22222222-2222-4222-8222-222222222222"
        : "11111111-1111-4111-8111-111111111111";
      state.projects.push({
        id,
        title: state.projects.length ? "Violet" : "Dawn",
        updatedAt: Date.now(),
      });
    }
    if (
      url.includes("/sessions/") ||
      url.endsWith("/projects") ||
      url.endsWith("/project/status") ||
      url.endsWith("/preview/open")
    ) {
      const wanted = new URL(req.url, "http://localhost").searchParams.get("projectId");
      const sessions = state.projects.map(({ id, title }) => ({
        id,
        title,
        mode: "motion",
        artifacts: [{ id: "art-" + id, title, projectId: id, kind: "motion-project" }],
        activeArtifactId: "art-" + id,
        messages: [],
      }));
      const current =
        sessions.find((s) => s.id === wanted || url.endsWith("/" + s.id)) ?? sessions.at(-1);
      return send({
        ...current,
        projectTitle: current?.title,
        projects: state.projects,
        activeId: current?.id,
        projectId: current?.id,
        sessionId: current?.id,
        artifact: current?.artifacts[0],
        revision: "v1",
        sessions,
      });
    }
    if (url === "/auth/me" || url.endsWith("/account/summary")) {
      if (state.expired) return res.writeHead(401).end("{}");
      const activeWorkspace = { id: state.workspace, name: state.workspace, role: "owner" };
      return send({
        authenticated: true,
        authMode: "dev",
        billing: { plan: "pro", credits: 10000 },
        activeWorkspace,
        user: { id: state.user, name: state.user },
        activeWorkspaceId: state.workspace,
        workspaces: [activeWorkspace],
      });
    }
    if (url.endsWith("/models/catalog")) return send({ models, mode: "opendesign" });
    if (action === "generate") {
      const model = models.find((m) => m.id === args.model || m.modality === args.modality);
      if (!model) return res.writeHead(400).end("{}");
      const { modality } = model;
      state.counts[modality]++;
      const job = {
        id: modality + state.counts[modality],
        model,
        modality,
        prompt: args.prompt,
        parameters: {},
        state: "running",
        progress: 20,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        requestHash: "",
        assets: [],
      };
      state.jobs.push(job);
      return send({ job });
    }
    if (action === "status" || action === "jobs") {
      const jobs = state.jobs.map((job) => {
        if (job.state === "running") {
          job.progress = 55;
          job.updatedAt = Date.now();
          if (state.finish) {
            job.progress = 100;
            job.state = "completed";
            const image = job.modality === "image",
              id = image ? "picture" : "clip";
            job.libraryAssets = [{ assetId: id, versionId: "v1" }];
            state.assets.push({
              id,
              name: image ? "Sunset" : "Orbit",
              modality: job.modality,
              createdAt: job.createdAt,
              updatedAt: job.updatedAt,
              currentVersionId: "v1",
              versions: [
                {
                  id: "v1",
                  createdAt: job.createdAt,
                  source: "upload",
                  filename: image ? "sun.png" : "orbit.mp4",
                  mimeType: image ? "image/png" : "video/mp4",
                  bytes: png.length,
                  sha256: "fixture",
                  references: [],
                },
              ],
            });
          }
        }
        return job;
      });
      return send(action === "jobs" ? { jobs } : { job: jobs.find((j) => j.id === args.jobId) });
    }
    if (action === "get") return send({ asset: state.assets.find((x) => x.id === args.assetId) });
    return send({
      jobs: [],
      assets: state.assets,
      total: state.assets.length,
      nextOffset: null,
      projects: [],
      chats: [],
      conversations: [],
      providers: [
        {
          id: "opendesign",
          available: true,
          credentialSource: "account",
          kinds: ["image", "video"],
          label: "Local",
          plan: "pro",
        },
      ],
      agents: [],
      routes: { image: models[0].id, video: models[1].id },
      capabilities: [],
      items: [],
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
}
