// Keep manual acceptance and blocked rows in sync. These are never passes.
const studio = 'Installed shell rejects loopback Studio host and certificate overrides. Production is off limits.';
const toast = 'No local Studio job source in the isolated package. Server notification policy differs from Windows 10/11.';
const session = 'Hosted interactive session cannot be suspended, locked or reauthenticated safely.';
const protocol = 'Unsigned rehearsal installer deliberately omits protocol registration.';
const display = 'Hosted desktop has no independently adjustable physical monitor. Chromium scale overrides are not OS DPI.';
export const manual = {
  popup: ['notify', toast, '文件 → 桌面选项开启任务通知，切到其他应用，等测试任务完成，检查横幅标题且只出现一次。'],
  center: ['notification-center', toast, '等横幅消失，Win+N（Win10 用 Win+A）查看通知中心，核对来源、标题与数量。'],
  click: ['return', toast, '打开 A/B 两窗，最小化任务所属的 A，点通知，只有 A 还原，草稿不变。'],
  denied: ['notify', toast, '在系统通知设置关闭 OpenDesign 通知，再完成任务，应无横幅且结果仍可查看。'],
  timeout: ['notify', toast, '暂停任务超过 90 秒再恢复并完成，检查通知中心无新增条目。'],
  jobs: ['dock-taskbar', studio, '任务运行到 25%、75% 和结束时看任务栏，进度应前进并清除。'],
  download: ['dock-taskbar', studio, '在任务进行中下载大文件，任务栏先显示下载进度，取消后恢复任务进度。'],
  badge: ['dock-taskbar', null, 'Windows 版没有角标或覆盖图标实现。'],
  jumplist: ['dock-taskbar', null, '没有自定义跳转列表，系统自动生成的最近项不算产品功能。'],
  imageMenu: ['context', studio, '右键测试图片，检查复制图片和图片另存为，保存后比对文件。'],
  image: ['clipboard', studio, '复制测试图片，在画图粘贴，核对尺寸和像素。'],
  dragIn: ['drag', studio, '从资源管理器拖入中文文件到项目，确认只添加一次且内容一致。'],
  dragOut: ['drag', studio, '将可拖出结果拖至空文件夹，对比文件字节，原结果应保留。'],
  reveal: ['folder', studio, '后台下载完成后点通知，资源管理器应选中刚下载的文件。'],
  external: ['external', studio, '点击测试页允许的外链，默认浏览器打开一次，原窗口仍在原页。'],
  warm: ['links', protocol + ' Offline recovery also suppresses warm activation.', '正常打开测试 Studio 并最小化，运行 opendesign-next://open，原窗口还原且无重复窗口。'],
  registry: ['protocol', protocol, '用已注册的内测包，检查 HKCU Software\\Classes\\opendesign-next 的 URL Protocol、所有者及命令行中带引号的程序路径、-- 和 "%1"。'],
  cold: ['links', protocol, '退出后 Win+R 运行 opendesign-next://open，只启动一个主窗。'],
  theme: ['theme', 'Recovery page uses a fixed background. No local Studio theme source.', '设置 → 个性化 → 颜色切换深浅色，核对未指定主题的项目和标题栏无需重启即更新。'],
  monitors: ['bounds', display, '拖到副屏后重启，位置应恢复，拔掉副屏再启动，标题栏应可操作。'],
  sleep: ['health', session, '保留草稿，开始菜单 → 电源 → 睡眠，唤醒后能继续编辑，无重复任务。'],
  lock: ['health', session, 'Win+L 后解锁，核对原窗口、账号、草稿和任务数量。'],
  network: ['offline', studio, '在隔离测试网断网后切换网络，点重试应恢复原项目和草稿。'],
  proxy: ['offline', 'Changing the runner proxy would affect the Actions control channel.', '系统代理切到不可达测试代理，检查错误提示，恢复代理并重试应回原项目。'],
  agent: ['agent', studio, '设置 → 本地 Agent 连接测试进程，确认授权后可用，撤销后访问被拒。'],
  taskClose: ['close', studio, '测试任务进行时留草稿，点 X 后取消，草稿和单个任务保留，再确认关闭并重新打开核对。'],
  taskQuit: ['quit', studio, '运行测试任务并开启退出确认，Ctrl+Q 后取消，再确认退出，进程清空，重启未重复提交。'],
  permission: ['startup', 'Hosted account cannot reproduce a user-denied startup approval.', '系统启动应用中禁用客户端，再尝试开启，确认提示指出系统设置且未虚报已启用。'],
  acceleration: ['acceleration', 'Hosted VM has no physical GPU for comparing hardware rendering.', '文件 → 桌面选项切换硬件加速，立即重启，核对勾选状态及任务管理器 GPU 引擎，再恢复。'],
  ...Object.fromEntries([125,150,200].map(n => ['dpi' + n, ['accessibility', display,
    '系统 → 显示 → 缩放选 ' + n + '%，重开应用，检查标题按钮、菜单、对话框和正文无裁切，点击位置准确。']])),
};
