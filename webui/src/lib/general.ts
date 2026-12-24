export type StartupMode = "off" | "quiet" | "window";
type StartupState = StartupMode | "old_quiet" | "old_window" | "unavailable" | "unsupported" | "foreign";
export type GeneralSettings = {
  host: "windows" | "server" | "preview" | "source";
  version: string;
  startup: StartupState;
  connections: { dsh: number; astrbot: number; managed: number };
};

export function startupChoice(mode: StartupState) {
  if (!["off", "quiet", "window", "old_quiet", "old_window"].includes(mode)) return null;
  return {
    enabled: mode !== "off",
    quiet: mode !== "window" && mode !== "old_window",
    needsRepair: mode.startsWith("old_"),
  };
}
