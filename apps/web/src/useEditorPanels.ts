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
  const [wideLeft, setWideLeft] = useState(false);
  const [wideRight, setWideRight] = useState(false);
  const [compactLeft, setCompactLeft] = useState(false);
  const [compactRight, setCompactRight] = useState(false);
  return {
    leftOpen: compact ? compactLeft : wideLeft,
    rightOpen: compact ? compactRight : wideRight,
    setLeftOpen: compact ? setCompactLeft : setWideLeft,
    setRightOpen: compact ? setCompactRight : setWideRight,
  };
}
