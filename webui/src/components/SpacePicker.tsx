import { Check } from "lucide-react";
import { SPACES } from "../lib/prefs";
import { useApp } from "../store";

/* What the sidebar puts first. Switching never hides a page for good. */
export function SpacePicker() {
  const { prefs, setPrefs } = useApp();
  return <div className="spaces" role="group" aria-label="空间模式">
    {SPACES.map(s => <button type="button" key={s.key} data-space-choice={s.key} aria-pressed={prefs.space === s.key}
      onClick={() => setPrefs({ space: s.key })}>
      <span className="space-sketch" aria-hidden="true"><i/><i/><i/><i/><i/></span>
      <strong>{s.title}{prefs.space === s.key && <Check/>}</strong><small>{s.line}</small>
    </button>)}
  </div>;
}
