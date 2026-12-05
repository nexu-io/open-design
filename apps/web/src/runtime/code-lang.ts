const SHIKI_LANG_BY_EXTENSION = new Map([
  ['js', 'javascript'],
  ['jsx', 'jsx'],
  ['ts', 'typescript'],
  ['tsx', 'tsx'],
  ['css', 'css'],
  ['scss', 'scss'],
  ['json', 'json'],
  ['py', 'python'],
  ['sh', 'bash'],
  ['bash', 'bash'],
  ['yml', 'yaml'],
  ['yaml', 'yaml'],
  ['rs', 'rust'],
  ['go', 'go'],
  ['java', 'java'],
  ['rb', 'ruby'],
  ['toml', 'toml'],
  ['htm', 'html'],
  ['html', 'html'],
  ['md', 'markdown'],
  ['markdown', 'markdown'],
]);

export function shikiLangForPath(path: string): string | null {
  const extension = /\.([a-z]+)$/i.exec(path)?.[1];
  return extension ? SHIKI_LANG_BY_EXTENSION.get(extension.toLowerCase()) ?? null : null;
}
