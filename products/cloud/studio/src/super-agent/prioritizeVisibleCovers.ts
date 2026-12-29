// Card rows wrap with the composer pane, so a fixed eager count misses some
// desktop covers and downloads offscreen rows on narrow screens.
export function prioritizeVisibleCovers(grid: HTMLElement | null) {
  if (!grid) return;
  for (const image of grid.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')) {
    const rect = image.getBoundingClientRect();
    if (rect.width && rect.top < window.innerHeight && rect.bottom > 0) {
      image.loading = 'eager';
    }
  }
}
