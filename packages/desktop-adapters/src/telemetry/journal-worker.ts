import { parentPort, workerData } from "node:worker_threads";
import { createJournal, type Command } from "./journal.js";

const run = createJournal(workerData);
parentPort!.on("message", (command: Command) => {
  try { parentPort!.postMessage(run(command, Date.now())); }
  catch { parentPort!.postMessage("failed"); }
  if (command === "exit" || command === "interrupted") parentPort!.close();
});
