/** Short, source-checked descriptions of the six forecasters (see src/engine_maintenance/*.py). */
import type { RulKey } from "./common";

export interface ModelProfile {
  family: string;
  /** One sentence: what it predicts from. */
  oneLine: string;
  /** How it was fit; each entry is one fact. */
  facts: string[];
}

/** One plain sentence per model, for the simple view. */
export const PLAIN_PROFILES: Record<RulKey, string> = {
  age_rul: "Uses only the engine's age: it predicts the flights left that similar engines of the same age had on average. No sensors.",
  ridge_rul: "Combines the sensor readings in a straight-line formula. Simple and fast, but it cannot capture curved patterns.",
  reference_forest_rul: "Many decision trees, each asking yes/no questions about the sensors, vote on how many flights are left.",
  tuned_forest_rul: "The same idea as the reference forest, with its tree sizes tuned separately for each engine group.",
  boosted_rul: "Many small decision trees built one after another, each correcting the mistakes of the ones before.",
  neural_rul: "A small neural network that learns the link between sensor readings and the flights left.",
};

export const SHARED_SENSOR_FACTS = [
  "One model per subset, fit on fit engines only.",
  "Training rows: every third cycle of each fit engine plus its failure cycle, weighted so every engine counts equally.",
  "Target: uncapped remaining cycles; forecasts below zero are floored at zero.",
  "Inputs: the same 46 causal features at a 2-cycle trailing window.",
];

export const MODEL_PROFILES: Record<RulKey, ModelProfile> = {
  age_rul: {
    family: "Lifetime table · no sensors",
    oneLine: "Forecasts the mean remaining life of the fit engines in the same subset that were still running at this age.",
    facts: [
      "Inputs: subset and operating age only. Nothing is fitted beyond the lifetime table.",
      "Ages past every fit engine's failure have no support; the point forecast is then zero. No validation inspection reaches such an age.",
      "It is the benchmark that tells you what the sensors add.",
    ],
  },
  ridge_rul: {
    family: "Penalized linear regression",
    oneLine: "A weighted linear model on standardized features, shrunk towards zero by an L2 penalty.",
    facts: ["Penalty α = 10, fixed (not tuned).", "Features are standardized inside the pipeline, so coefficients are comparable across features."],
  },
  reference_forest_rul: {
    family: "Random forest · fixed settings",
    oneLine: "An average of 48 regression trees grown on bootstrap samples with random feature subsets.",
    facts: [
      "Settings: 48 trees, depth ≤ 12, ≥ 8 rows per leaf, 65% of features per split, 80% of rows per tree.",
      "The same settings in every subset; it was the model used to choose the trailing window.",
    ],
  },
  tuned_forest_rul: {
    family: "Random forest · tuned per subset",
    oneLine: "The reference forest with depth and leaf size chosen separately in each subset by grouped cross-validation.",
    facts: [
      "Grid: depth {6, 12, 18, none} × minimum leaf {1, 3, 8, 24} rows; other settings as the reference forest.",
      "Selected by MAE pooled over held-out inspections, then refit on all fit engines of the subset.",
    ],
  },
  boosted_rul: {
    family: "Gradient-boosted trees (histogram)",
    oneLine: "100 small trees added one after another, each fitting what the previous ones got wrong.",
    facts: [
      "Learning rate 0.06, squared error, no early stopping.",
      "Grid per subset: maximum leaves {7, 15, 31} × minimum leaf {3, 8, 20} rows, chosen by grouped CV.",
    ],
  },
  neural_rul: {
    family: "Multilayer perceptron",
    oneLine: "A small fully connected ReLU network trained with Adam on standardized inputs and a standardized target.",
    facts: [
      "Candidates: one layer of 12, 24 or 48 units, or two layers (20, 10), (10, 9), (38, 13); chosen per subset by grouped CV.",
      "Up to 500 epochs; training stops after 15 epochs without a 0.0005 loss improvement. No early-stopping hold-out.",
    ],
  },
};
