import { useState, useSyncExternalStore } from "react";

const compactQuery = "(max-width: 960px)";
const isCompact = () => window.matchMedia(compactQuery).matches;
function subscribe(onChange: () => void) {
  const media = window.matchMedia(compactQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useEditorPanels() {
  const compact = useSyncExternalStore(subscribe, isCompact, () => false);
  // Temporary narrow windows must not overwrite the user's desktop choices.
  const [wideLeft, setWideLeft] = useState(true);
  const [wideRight, setWideRight] = useState(true);
  const [compactLeft, setCompactLeft] = useState(
    () => isCompact() && window.innerWidth > 700,
  );
  const [compactRight, setCompactRight] = useState(false);
  return {
    leftOpen: compact ? compactLeft : wideLeft,
    rightOpen: compact ? compactRight : wideRight,
    setLeftOpen: compact ? setCompactLeft : setWideLeft,
    setRightOpen: compact ? setCompactRight : setWideRight,
  };
}
