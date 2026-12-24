process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
process.parentPort.postMessage("ready");
