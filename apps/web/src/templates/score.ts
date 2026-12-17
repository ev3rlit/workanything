// The same line score at gallery and poster scale. A single path keeps it
// editable as one design element, without a remote font or a media asset.
export function scorePath() {
  return Array.from({ length: 52 }, (_, i) => {
    const t = i / 51;
    return `M-30 ${Math.round(285 - 100 * t)} C100 ${Math.round(50 + 350 * t)},146 ${Math.round(16 + 260 * t)},242 ${Math.round(158 + 73 * t)} S400 ${Math.round(370 - 400 * t)},550 ${Math.round(110 + 134 * t)}`;
  }).join(" ");
}
