/** The full help registry: one module per app area keeps edits independent. */
import type { HelpRegistry } from "./types";
import { BUSINESS_TOPICS } from "./topics/business";
import { SCIENCE_TOPICS } from "./topics/science";
import { SHARED_TOPICS } from "./topics/shared";

export const HELP: HelpRegistry = { ...SHARED_TOPICS, ...BUSINESS_TOPICS, ...SCIENCE_TOPICS };
export type { HelpRegistry, HelpTopic } from "./types";
