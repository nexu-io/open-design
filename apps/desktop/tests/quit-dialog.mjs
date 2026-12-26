import assert from "node:assert/strict";
import { dialog } from "electron";
import text from "../src/project-text.json" with { type: "json" };

export function observeDialogs(expected = "leave") {
  const prompts = [], notices = [];
  function log(kind, options, response) {
    const { message, buttons, cancelId, defaultId } = options;
    console.log("DIALOG", JSON.stringify({ ms: Math.round(performance.now()), kind, message,
      buttons: buttons ?? ["OK"], cancelId, defaultId, response }));
  }
  dialog.showMessageBoxSync = (_, options) => {
    const response = options.message === text.en[expected] ? 1 : 0;
    log("question", options, response);
    prompts.push(options);
    assert.equal(prompts.length, 1);
    assert.equal(options.message, text.en[expected]);
    assert.deepEqual(options.buttons, text.en[expected + "Buttons"]);
    assert.equal(options.cancelId, 0);
    return response;
  };
  dialog.showMessageBox = async (_, options) => {
    log("notice", options, 0);
    notices.push(options.message);
    return { response: 0 };
  };
  return { prompts, notices, cancelled: text.en.leaveCancelled };
}
