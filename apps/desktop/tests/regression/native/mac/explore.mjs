// Each launch owns a fresh profile. The control must reproduce on THIS machine.
export const coldStarts = { control: 7, candidate: 4 };
export const clicks = { control: 1, candidate: 5 };

export function guestRead({ method, url, resourceType }) {
  const target = URL.parse(url);
  if (!target || !["GET", "HEAD", "OPTIONS"].includes(method) || target.username || target.password)
    return false;
  if (resourceType === "mainFrame")
    return target.origin === "https://open-design.ai" && target.pathname === "/studio/";
  return ["https:", "blob:", "data:"].includes(target.protocol);
}

export function validFooter(footer, role) {
  return (
    footer?.container === "inline-size" &&
    footer.offscreen === true &&
    (footer.visibility === "auto" || (role === "candidate" && footer.visibility === "visible"))
  );
}

export function verdict(os, trials) {
  const old = trials.control.filter((s) => s === "crashed").length;
  const current = trials.candidate.filter((s) => s === "crashed").length;
  const detail = `macOS ${os}, beta.3 crashes ${old}/${trials.control.length}, candidate crashes ${current}/${trials.candidate.length} cold starts`;
  const reject = (status, reason) => ({ status, reason: reason + ". " + detail, detail });
  // A later unavailable page cannot erase an already observed regression.
  if (old && current) return reject("fail", "Candidate renderer crashed after AX right-click");
  for (const role of ["control", "candidate"]) {
    const issue = trials[role].find((s) => !["ok", "crashed"].includes(s));
    if (issue) return reject("blocked", role + " " + issue);
    if (trials[role].length !== coldStarts[role]) return reject("blocked", role + " sample incomplete");
  }
  if (!old) return reject("invalid", "No control crash on first right-click");
  return { status: "pass", detail: detail + ", 20 candidate image menus observed" };
}
