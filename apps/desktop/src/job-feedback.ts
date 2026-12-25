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
      console.warn("Desktop progress unavailable.");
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

export function nativeProgress(win: Electron.BrowserWindow): ReturnType<typeof windowProgress> {
  return windowProgress(value => {
    if (!win.isDestroyed()) win.setProgressBar(value, value === 2 ? { mode: "indeterminate" } : undefined);
  });
}
