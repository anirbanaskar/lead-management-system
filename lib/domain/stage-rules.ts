/**
 * Which pipeline stage a lead ends up in after a call is logged. Pure: unit tested.
 *
 *  1. An Admin's explicit choice always wins.
 *  2. The status maps to a stage:
 *     - won/lost stages (Admitted, Lost) always apply;
 *     - a closed lead (Admitted/Lost) getting a non-closing status reopens into the mapped stage;
 *     - otherwise, with "forward only" on, a lead never moves back down the funnel.
 *  3. No mapping:
 *     - a closed lead getting a non-closing status reopens into "Contacted";
 *     - the first connected call moves a "New" lead to "Contacted";
 *     - otherwise the stage stays.
 */
export interface StageRef {
  id: string;
  kind: "open" | "won" | "lost";
  sortOrder: number;
  code?: string | null;
}

export interface StageDecisionInput {
  current: StageRef;
  mapped: StageRef | null;
  contacted: StageRef | null;
  isConnected: boolean;
  isTerminal: boolean;
  forwardOnly: boolean;
  override?: StageRef | null;
}

export function decideStageAfterCall(p: StageDecisionInput): StageRef {
  if (p.override) return p.override;
  const currentClosed = p.current.kind !== "open";

  if (p.mapped) {
    if (p.mapped.kind !== "open") return p.mapped;
    if (currentClosed && !p.isTerminal) return p.mapped;
    if (currentClosed) return p.current;
    if (p.forwardOnly && p.mapped.sortOrder <= p.current.sortOrder) return p.current;
    return p.mapped;
  }

  if (currentClosed && !p.isTerminal) return p.contacted ?? p.current;
  if (p.current.code === "new" && p.isConnected && p.contacted) return p.contacted;
  return p.current;
}
