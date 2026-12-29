/**
 * The Motion Skill and template catalog a cloud turn's attachments are checked against (OPEND-6350).
 *
 * The api binds it to the catalogs its MCP tools read (`openmotion_get_skill`, `openmotion_get_template`) and to the
 * Skills page cards, so a Skill or template the user attaches is one the Agent can then use. Without it, such
 * attachments are refused. A lookup that cannot reach its catalog throws instead of returning null.
 */
export type PilotCatalog = {
  /**
   * A Skill of the Skills page by its ID; null when there is none. `technique` is set for a technique card that
   * has no library SKILL.md, so `openmotion_get_skill` cannot read it and the Agent follows the technique instead.
   */
  skill(id: string): Promise<{ title: string; technique?: string; repository?: string } | null>;
  /** A Motion template by its ID; null when there is none. */
  template(id: string): Promise<{ title: string } | null>;
  /** A published Prism social-viral template by its ID; null when missing or delisted. */
  socialTemplate?(id: string): Promise<{ title: string } | null>;
};

let catalog: PilotCatalog | undefined;

export function setPilotCatalog(value: PilotCatalog | undefined): void {
  catalog = value;
}

export function pilotCatalog(): PilotCatalog | undefined {
  return catalog;
}
