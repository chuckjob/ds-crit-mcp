/**
 * ds-crit-mcp — rulebook schema.
 *
 * The rulebook is the single machine-readable spec the engine reads. It has two
 * rule classes with deliberately different trust profiles:
 *   1. DeterministicCheck  — objective, code-evaluable, near-zero false positives.
 *   2. ComponentChoiceRule — semantic ("wrong component for the job"). Advisory.
 *
 * Edit rulebook.json to describe YOUR design system: list your token names in
 * `validTokenRefs`, your library components in `componentRegistry`, and tune the
 * checks, guards, and component-choice rules to taste.
 */

/** How loud a finding is. Severity is about correctness, not novelty. */
export type Severity = 'error' | 'warn' | 'info';

/** Who should see a finding (lets a client hide eng-only noise from designers). */
export type Audience = 'designer' | 'eng' | 'both';

/**
 * How fixable a finding is, so a UI knows whether to offer a button or just advice.
 *   mechanical — applyable deterministically (e.g. snap to scale)
 *   assisted   — known fix, needs one human choice (which token?)
 *   advisory   — judgment call; explain and link, never auto-apply
 */
export type Fixability = 'mechanical' | 'assisted' | 'advisory';

export type CheckCategory = 'token' | 'identity' | 'structure';

/** A pointer back to the rule's rationale so every finding can cite WHY. */
export interface Citation {
  /** Human label, e.g. "Design tokens — bind every color to a token". */
  source: string;
  /** Optional link to your own docs. */
  docPath?: string;
}

// 1. Deterministic checks (high trust)
export interface DeterministicCheck {
  id: string;                 // e.g. "token/unbound-fill"
  title: string;
  category: CheckCategory;
  severity: Severity;
  audience: Audience;
  fixability: Fixability;
  /** One-line plain-language statement of the rule (shown by explain_rule). */
  rule: string;
  /** Doc-only message template; the engine builds its own messages. */
  message?: string;
  inspects?: string[];
  fix?: { action: string; note?: string };
  citation?: Citation;
}

/**
 * False-positive guards. A node matching any active guard is EXEMPT from the
 * checks it lists (or all checks if `checks` is omitted) so the bot doesn't
 * flag decorative art, editor chrome, or pages you don't audit.
 */
export interface Guard {
  id: string;
  reason: string;
  match:
    | { kind: 'fillColor'; colors: string[] }
    | { kind: 'strokeDashed'; colors: string[] }
    | { kind: 'pageName'; names: string[] }
    | { kind: 'nodeNameRegex'; pattern: string };
  /** Which check ids this guard exempts. Omit = exempt from all. */
  checks?: string[];
}

// 2. Component-choice rules (semantic — advisory)
export interface ComponentChoiceRule {
  id: string;                 // e.g. "choice/tabs-vs-togglebutton"
  smell: string;              // the observable trigger
  suspect: string;            // what they likely reached for
  recommended: string;        // what they probably want instead
  guidance: string;           // when-to-use disambiguation, shown verbatim
  antiPattern: string;
  severity: Severity;         // semantic rules are 'info' or 'warn', never 'error'
  audience: Audience;
  confidence: 'high' | 'medium' | 'low';
  citation?: Citation;
}

// 3. Workflow rules (advisory process nudges — context-triggered, page-level)
export interface WorkflowRule {
  id: string;
  title: string;
  trigger: { kind: 'pageNameRegex'; pattern: string };
  message: string;
  severity: Severity;
  audience: Audience;
  link?: string;
  citation?: Citation;
}

/** A component with a one-line "use it when" and intent keywords (for suggest_component). */
export interface ComponentCatalogEntry {
  name: string;
  use: string;
  aliases: string[];
}

export interface Rulebook {
  version: string;
  /** Token names considered valid bindings. Fill with YOUR design system's tokens. */
  validTokenRefs: string[];
  /** Published text style names. Optional. */
  publishedTextStyles: string[];
  /** Your library component keys/names; an instance whose key is not here is "non-library". */
  componentRegistry: { key: string; name: string }[];
  /**
   * Gate for identity/non-library-component. The check only emits when the
   * registry is known to cover EVERY library component, since a partial registry
   * would flag legitimate instances. Defaults false.
   */
  registryComplete: boolean;
  deterministicChecks: DeterministicCheck[];
  guards: Guard[];
  componentChoiceRules: ComponentChoiceRule[];
  workflowRules: WorkflowRule[];
  componentCatalog: ComponentCatalogEntry[];
}
