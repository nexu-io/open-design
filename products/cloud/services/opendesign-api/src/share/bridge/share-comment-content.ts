export function isValidShareCommentContent(note: string): boolean {
  return note.trim().length > 0;
}
