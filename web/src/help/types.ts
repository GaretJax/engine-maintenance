/** Contextual help topics shown in the right-side drawer. */
import type { TabId } from "../state/store";

/**
 * Text fields accept a tiny inline markup: **bold**, *italic*, `code`, and
 * [[topic.id|label]] links to other topics ([[reading]] opens the reading list). Each array entry is one paragraph or bullet.
 */
export interface HelpTopic {
  /** Drawer heading. */
  title: string;
  /** Grouping in the topic index, e.g. "Scenario studio". */
  area: string;
  /** One or two sentences: what the element is and why it matters. */
  summary: string;
  /** Where the numbers come from (export files, CLI commands, live simulation). */
  source?: string[];
  /** How it is computed: model, algorithm, formula. */
  method?: string[];
  /** How to read it, and what a good or bad value looks like. */
  read?: string[];
  /** Limits, overfitting warnings, assumptions. Shown in an amber box. */
  caveats?: string[];
  /** Other topic ids worth reading next. */
  related?: string[];
  /** Ids from `references.ts`: external papers, docs and data for further reading. */
  reading?: string[];
  /** A tab where this is explored further. */
  tab?: TabId;
}

export type HelpRegistry = Record<string, HelpTopic>;
