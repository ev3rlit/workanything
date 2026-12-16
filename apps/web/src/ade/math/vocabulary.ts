// Kept separate so the picker can recognize a formula without loading Math.js.
export const scalarFunctions = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sqrt",
  "exp",
  "log",
  "abs",
  "floor",
  "ceil",
  "round",
  "min",
  "max",
] as const;

export const seriesVariables = ["x", "a", "b", "n", "pi", "e"] as const;
