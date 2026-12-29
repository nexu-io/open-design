export function visibleSharePins<T>(
  pins: T[],
  sidebarOpen: boolean,
  commentMode: boolean,
): T[] {
  return sidebarOpen || commentMode ? pins : [];
}
