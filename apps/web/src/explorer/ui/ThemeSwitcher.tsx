import { ExplorerIcon } from "./ExplorerIcon";

export type ThemeMode = "light" | "dark";

interface ThemeSwitcherProps {
  readonly mode: ThemeMode;
  readonly onChange: (mode: ThemeMode) => void;
}

export function ThemeSwitcher({ mode, onChange }: ThemeSwitcherProps) {
  return (
    <div className="cs-theme-switch" role="group" aria-label="Color theme" data-theme={mode} data-testid="theme-switch">
      <span className="cs-theme-switch-thumb" aria-hidden="true" />
      <button
        type="button"
        className="cs-theme-option"
        aria-pressed={mode === "light"}
        onClick={() => onChange("light")}
        data-testid="theme-light-btn"
      >
        <ExplorerIcon name="sun" size={14} />
        <span>Light</span>
      </button>
      <button
        type="button"
        className="cs-theme-option"
        aria-pressed={mode === "dark"}
        onClick={() => onChange("dark")}
        data-testid="theme-dark-btn"
      >
        <ExplorerIcon name="moon" size={14} />
        <span>Dark</span>
      </button>
    </div>
  );
}
