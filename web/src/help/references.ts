/**
 * External readings cited from help topics. Every link here was checked to
 * resolve (DOIs against Crossref or doi.org, other pages returning 200).
 * Add entries only after checking them the same way; topics refer to them by id.
 * The two government pages (gao2026, aflcmc-cbm) are cited from the project
 * proposal; their sites refuse automated checks.
 */
export type ReferenceKind = "paper" | "book" | "docs" | "data" | "article";

export interface Reference {
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  url: string;
  kind: ReferenceKind;
  /** One line on why it is worth reading here. */
  note?: string;
}

const doi = (d: string) => `https://doi.org/${d}`;

export const REFERENCES: Record<string, Reference> = {
  // Data set and prognostics
  saxena2008: {
    title: "Damage propagation modeling for aircraft engine run-to-failure simulation",
    authors: "A. Saxena, K. Goebel, D. Simon, N. Eklund",
    year: 2008,
    venue: "International Conference on Prognostics and Health Management (PHM 2008)",
    url: doi("10.1109/PHM.2008.4711414"),
    kind: "paper",
    note: "How the C-MAPSS run-to-failure trajectories were generated: the source of the data.",
  },
  "nasa-pcoe": {
    title: "PCoE data set repository (Turbofan Engine Degradation Simulation)",
    authors: "NASA Ames Prognostics Center of Excellence",
    url: "https://www.nasa.gov/intelligent-systems-division/discovery-and-systems-health/pcoe/pcoe-data-set-repository/",
    kind: "data",
    note: "Official download page for the C-MAPSS files and their readme.",
  },
  ramasso2014: {
    title: "Performance benchmarking and analysis of prognostic methods for CMAPSS datasets",
    authors: "E. Ramasso, A. Saxena",
    year: 2014,
    venue: "International Journal of Prognostics and Health Management 5(2)",
    url: doi("10.36001/ijphm.2014.v5i2.2236"),
    kind: "paper",
    note: "Survey of published C-MAPSS results and of the pitfalls in comparing them.",
  },
  heimes2008: {
    title: "Recurrent neural networks for remaining useful life estimation",
    authors: "F. O. Heimes",
    year: 2008,
    venue: "International Conference on Prognostics and Health Management (PHM 2008)",
    url: doi("10.1109/PHM.2008.4711422"),
    kind: "paper",
    note: "Origin of the capped (piecewise-linear) RUL target widely used on C-MAPSS.",
  },
  lei2018: {
    title: "Machinery health prognostics: A systematic review from data acquisition to RUL prediction",
    authors: "Y. Lei, N. Li, L. Guo, N. Li, T. Yan, J. Lin",
    year: 2018,
    venue: "Mechanical Systems and Signal Processing 104",
    url: doi("10.1016/j.ymssp.2017.11.016"),
    kind: "paper",
    note: "Broad review of the prognostics pipeline: health indicators, stages, RUL models.",
  },
  arias2021: {
    title: "Aircraft engine run-to-failure dataset under real flight conditions for prognostics and diagnostics",
    authors: "M. Arias Chao, C. Kulkarni, K. Goebel, O. Fink",
    year: 2021,
    venue: "Data 6(1)",
    url: doi("10.3390/data6010005"),
    kind: "data",
    note: "N-CMAPSS: the follow-up data set with recorded commercial flight profiles, named in the proposal as a possible extension.",
  },
  mitici2023: {
    title: "Dynamic predictive maintenance for multiple components using data-driven probabilistic RUL prognostics: The case of turbofan engines",
    authors: "M. Mitici, I. de Pater, A. Barros, Z. Zeng",
    year: 2023,
    venue: "Reliability Engineering & System Safety 234",
    url: doi("10.1016/j.ress.2023.109199"),
    kind: "paper",
    note: "Probabilistic RUL forecasts driving maintenance scheduling under constraints: the closest prior work to this project.",
  },
  gao2026: {
    title: "Aerial refueling tankers: Air Force needs more focused metrics and a risk-based mitigation plan to improve sustainment (GAO-26-109154)",
    authors: "U.S. Government Accountability Office",
    year: 2026,
    url: "https://www.gao.gov/products/gao-26-109154",
    kind: "article",
    note: "KC-135 and KC-46A fleets below availability standards FY19–FY25; the motivation in the proposal.",
  },
  "aflcmc-cbm": {
    title: "Condition Based Maintenance Plus (CBM+)",
    authors: "Air Force Life Cycle Management Center",
    url: "https://www.aflcmc.af.mil/RSO-CBM-Plus/",
    kind: "docs",
    note: "The USAF program that already uses AI/ML on sensor and maintenance data.",
  },
  dejonge2020: {
    title: "A review on maintenance optimization",
    authors: "B. de Jonge, P. A. Scarf",
    year: 2020,
    venue: "European Journal of Operational Research 285(3)",
    url: doi("10.1016/j.ejor.2019.09.047"),
    kind: "paper",
    note: "Survey of maintenance policies and how they are optimized, including condition-based ones.",
  },

  // Models
  breiman2001: {
    title: "Random forests",
    authors: "L. Breiman",
    year: 2001,
    venue: "Machine Learning 45",
    url: doi("10.1023/A:1010933404324"),
    kind: "paper",
  },
  friedman2001: {
    title: "Greedy function approximation: A gradient boosting machine",
    authors: "J. H. Friedman",
    year: 2001,
    venue: "Annals of Statistics 29(5)",
    url: doi("10.1214/aos/1013203451"),
    kind: "paper",
  },
  hoerl1970: {
    title: "Ridge regression: Biased estimation for nonorthogonal problems",
    authors: "A. E. Hoerl, R. W. Kennard",
    year: 1970,
    venue: "Technometrics 12(1)",
    url: doi("10.1080/00401706.1970.10488634"),
    kind: "paper",
  },
  kingma2014: {
    title: "Adam: A method for stochastic optimization",
    authors: "D. P. Kingma, J. Ba",
    year: 2014,
    venue: "arXiv:1412.6980",
    url: "https://arxiv.org/abs/1412.6980",
    kind: "paper",
    note: "The optimizer behind scikit-learn's MLP.",
  },
  esl: {
    title: "The Elements of Statistical Learning (2nd ed.)",
    authors: "T. Hastie, R. Tibshirani, J. Friedman",
    year: 2009,
    venue: "Springer; free PDF from the authors",
    url: "https://hastie.su.domains/ElemStatLearn/",
    kind: "book",
    note: "Reference text for ridge, trees, forests, boosting and cross-validation.",
  },
  "sklearn-linear": {
    title: "scikit-learn user guide: Linear models (ridge)",
    url: "https://scikit-learn.org/stable/modules/linear_model.html",
    kind: "docs",
  },
  "sklearn-ensemble": {
    title: "scikit-learn user guide: Ensembles (random forests, gradient boosting)",
    url: "https://scikit-learn.org/stable/modules/ensemble.html",
    kind: "docs",
  },
  "sklearn-mlp": {
    title: "scikit-learn user guide: Neural network models (supervised)",
    url: "https://scikit-learn.org/stable/modules/neural_networks_supervised.html",
    kind: "docs",
  },

  // Validation, importance, overfitting
  "sklearn-cv": {
    title: "scikit-learn user guide: Cross-validation",
    url: "https://scikit-learn.org/stable/modules/cross_validation.html",
    kind: "docs",
    note: "Why splits must respect groups (here: engines) to avoid leakage.",
  },
  cawley2010: {
    title: "On over-fitting in model selection and subsequent selection bias in performance evaluation",
    authors: "G. C. Cawley, N. L. C. Talbot",
    year: 2010,
    venue: "Journal of Machine Learning Research 11",
    url: "https://jmlr.org/papers/v11/cawley10a.html",
    kind: "paper",
    note: "Selecting on the same data you report on biases the reported score upward.",
  },
  smith2006: {
    title: "The optimizer's curse: Skepticism and postdecision surprise in decision analysis",
    authors: "J. E. Smith, R. L. Winkler",
    year: 2006,
    venue: "Management Science 52(3)",
    url: doi("10.1287/mnsc.1050.0451"),
    kind: "paper",
    note: "Why the best-looking option among many noisy estimates disappoints in practice.",
  },
  strobl2007: {
    title: "Bias in random forest variable importance measures: Illustrations, sources and a solution",
    authors: "C. Strobl, A.-L. Boulesteix, A. Zeileis, T. Hothorn",
    year: 2007,
    venue: "BMC Bioinformatics 8",
    url: doi("10.1186/1471-2105-8-25"),
    kind: "paper",
    note: "Impurity importances favour some features; read them as rough rankings.",
  },
  "sklearn-permutation": {
    title: "scikit-learn user guide: Permutation feature importance",
    url: "https://scikit-learn.org/stable/modules/permutation_importance.html",
    kind: "docs",
  },

  // Probabilities and calibration
  niculescu2005: {
    title: "Predicting good probabilities with supervised learning",
    authors: "A. Niculescu-Mizil, R. Caruana",
    year: 2005,
    venue: "Proceedings of ICML 2005",
    url: doi("10.1145/1102351.1102430"),
    kind: "paper",
    note: "Which models give miscalibrated scores, and how Platt and isotonic calibration fix them.",
  },
  "sklearn-calibration": {
    title: "scikit-learn user guide: Probability calibration",
    url: "https://scikit-learn.org/stable/modules/calibration.html",
    kind: "docs",
  },
  brier1950: {
    title: "Verification of forecasts expressed in terms of probability",
    authors: "G. W. Brier",
    year: 1950,
    venue: "Monthly Weather Review 78(1)",
    url: doi("10.1175/1520-0493(1950)078<0001:VOFEIT>2.0.CO;2"),
    kind: "paper",
  },
  "brier-wiki": {
    title: "Brier score",
    venue: "Wikipedia",
    url: "https://en.wikipedia.org/wiki/Brier_score",
    kind: "article",
  },
  wilson1927: {
    title: "Probable inference, the law of succession, and statistical inference",
    authors: "E. B. Wilson",
    year: 1927,
    venue: "Journal of the American Statistical Association 22(158)",
    url: doi("10.1080/01621459.1927.10502953"),
    kind: "paper",
    note: "The interval used for observed failure rates in calibration bins.",
  },
  "wilson-wiki": {
    title: "Binomial proportion confidence interval: Wilson score interval",
    venue: "Wikipedia",
    url: "https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval",
    kind: "article",
  },

  // Simulation and optimization
  "variance-reduction": {
    title: "Variance reduction (common random numbers)",
    venue: "Wikipedia",
    url: "https://en.wikipedia.org/wiki/Variance_reduction",
    kind: "article",
    note: "Why comparing configurations on the same random draws gives sharper differences.",
  },
  "littles-law": {
    title: "Little's law",
    venue: "Wikipedia",
    url: "https://en.wikipedia.org/wiki/Little%27s_law",
    kind: "article",
    note: "Queue length = arrival rate × time in system: a sanity check for bays and waiting lines.",
  },
  pareto: {
    title: "Pareto efficiency",
    venue: "Wikipedia",
    url: "https://en.wikipedia.org/wiki/Pareto_efficiency",
    kind: "article",
  },
  huangfu2018: {
    title: "Parallelizing the dual revised simplex method",
    authors: "Q. Huangfu, J. A. J. Hall",
    year: 2018,
    venue: "Mathematical Programming Computation 10",
    url: doi("10.1007/s12532-017-0130-5"),
    kind: "paper",
    note: "The algorithm in HiGHS, the LP solver used for the hindsight bound.",
  },
  highs: {
    title: "HiGHS: high-performance linear optimization",
    url: "https://highs.dev/",
    kind: "docs",
  },
  "scipy-milp": {
    title: "SciPy: scipy.optimize.milp",
    url: "https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.milp.html",
    kind: "docs",
    note: "The CLI's interface to HiGHS.",
  },
  oneill2014: {
    title: "PCG: A family of simple fast space-efficient statistically good algorithms for random number generation",
    authors: "M. E. O'Neill",
    year: 2014,
    venue: "Harvey Mudd College technical report",
    url: "https://www.pcg-random.org/paper.html",
    kind: "paper",
  },
  "numpy-pcg64": {
    title: "NumPy: PCG64 bit generator",
    url: "https://numpy.org/doc/stable/reference/random/bit_generators/pcg64.html",
    kind: "docs",
    note: "The generator the browser port reproduces draw for draw.",
  },
};
