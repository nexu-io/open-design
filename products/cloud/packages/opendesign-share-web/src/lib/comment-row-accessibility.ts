export function commentRowAccessibleName(
  name: string,
  text: string,
  timestamp: string,
) {
  return `Open comment by ${name}: ${text}, ${timestamp}`;
}
