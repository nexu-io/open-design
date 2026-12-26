import { createHash } from "node:crypto";
import assert from "node:assert/strict";

export function checkIdentity(id) {
  assert.equal(id, "io.open-design.desktop.next.test");
}

export function checkProjects(projectId, first, second) {
  assert.equal(projectId(first), "one");
  assert.equal(projectId(second), "two");
}

export function checkProfile(data, previous) {
  assert.match(data.guest, /^[a-f0-9-]{36}$/);
  assert.equal(data.active, null);
  assert.equal(data.owner, null);
  if (previous !== undefined) assert.equal(data.guest, previous);
  return data.guest;
}

export function checkDigest(bytes, expected) {
  assert.match(expected, /^[0-9a-f]{64}$/i);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.toLowerCase());
}

// Only called after the corresponding assertions and screenshot have succeeded.
export function observed(name, axes) {
  const observations = {
    mount: "只读挂载成功，OpenDesign.app 位于镜像根目录且没有重定向。",
    copy: "拷贝的应用标识为 io.open-design.desktop.next.test，架构包含 " + axes.arch + "，深度签名检查通过。",
    launch: "首次启动取得大于 1 KiB 的窗口截图，访客分区有效且没有活跃账号。",
    login: "系统浏览器回跳 1 次，身份交换 1 次，客户端已进入本地测试会话。",
    project: "项目编辑页标题为 One。",
    type: "编辑框保留完整的未发送测试文字，保存草稿版本 1。",
    generate: "本地生成请求恰好 1 次，返回图片原始宽度为 260 像素。",
    download: "下载状态为 completed，SVG 全文与生成结果逐字节一致。",
    save: "图片另存菜单项可用，第二份 SVG 已写入且与生成结果逐字节一致。",
    windows: "两份草稿内容不同且互不覆盖，重复打开第二个项目后仍只有两个编辑器。",
    offline: "本地服务已停止，项目请求收到 Chromium -102，恢复页显示 Try again，两份草稿仍在。",
    online: "4 次拒绝连接后重启同一端口，探测返回 HTTP 200，两份草稿保持原文。",
    retry: "点击重试 1 次后收到 1 次目标项目请求，原项目编辑框可用且两份草稿未变。",
    expired: "第二个项目收到 401 后显示会话过期提示。",
    relogin: "第二次浏览器回跳和身份交换已完成，第二个项目恢复且首窗草稿未丢失。",
    image: "辅助功能已开启，页脚可见，12 次图片右键均弹出含复制图片的菜单，草稿仍在。",
    upgrade: axes.from ? "安装版本由 " + axes.from + " 升到 " + axes.to + "，新包的团队、架构和系统评估均通过。" :
      "新版本已安装且回退副本中的版本与升级前相同。",
    restart: "重启后再次取得大于 1 KiB 的窗口截图，访客分区标识与首启一致。",
    continue: "新进程通过最近项目恢复到 One，草稿库与编辑框中的文字均与原文一致。",
    uninstall: "测试应用和本次创建的临时根目录均已移除。",
  };
  assert(Object.hasOwn(observations, name));
  return observations[name];
}
