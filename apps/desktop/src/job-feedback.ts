// Downloads already calculate a byte-weighted value. Keep it independent of
// equal-weight job samples so clearing either group restores the other.
export function windowProgress(write: (value: number) => void): {
  downloads(value: number): void;
  jobs(samples: readonly (number | undefined)[]): void;
} {
  let download = -1,
    jobs = -1;
  function draw(): void {
    try {
      write(download < 0 ? jobs : download);
    } catch {
      /* Window closed. */
    }
  }
  return {
    downloads(value) {
      download = value;
      draw();
    },
    jobs(samples) {
      jobs = !samples.length
        ? -1
        : samples.includes(undefined)
          ? 2
          : samples.reduce<number>((sum, n) => sum + (n ?? 0), 0) / samples.length;
      draw();
    },
  };
}

export interface TaskNotifications {
  enabled(): boolean;
  menu(zh: boolean): Electron.MenuItemConstructorOptions;
}

export function taskNotifications(read: () => boolean, save: (enabled: boolean) => void): TaskNotifications {
  return {
    enabled: read,
    menu: (zh) => ({
      type: "checkbox",
      label: zh ? "任务通知" : "Task notifications",
      checked: read(),
      click(item) {
        try {
          save(item.checked);
        } catch {
          item.checked = read();
        }
      },
    }),
  };
}
