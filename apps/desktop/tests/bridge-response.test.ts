import assert from "node:assert/strict";
import { it } from "node:test";
import { createCanonicalError } from "@open-design/bridge-contract";
import { createPreloadBridge } from "../dist/preload.js";
import { loadDistributionManifest } from "../dist/main.js";

it("grants privileges only on the dedicated origin", () => {
  assert.deepEqual(loadDistributionManifest().privilegedDocuments.map(r=>r.origin), ["https://apps.open-design.ai"]);
});
it("unwraps successful IPC results and rejects canonical errors or invalid responses", async () => {
  const error = createCanonicalError("FORBIDDEN","incident1");
  let reply: unknown = {ok:false,error};
  const bridge = createPreloadBridge({async invokeChannel(){return reply;}, sendSyncDrag(){},subscribeTopic(){return ()=>{};}});
  await assert.rejects(()=>bridge.info(),{code:"FORBIDDEN"});
  await assert.rejects(()=>bridge.invoke("example",null),{code:"FORBIDDEN"});
  reply={ok:true,data:"ok"};
  assert.equal(await bridge.invoke("example",null),"ok");
  await assert.rejects(()=>bridge.info());
  reply={};
  await assert.rejects(()=>bridge.invoke("example",null));
});
