import { Component, type ReactNode } from "react";

const KEY = "tudumm.reloads";
const DELAYS = [300, 2_000, 5_000, 10_000];

/** A page's code failed to load: the site was updated while this tab was open, or the network dropped. */
export function isLoadError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload CSS|ChunkLoadError|MIME type/i.test(m);
}

/** How long to wait before the next automatic reload; null once enough have been tried. */
export function nextReload(): number | null {
  try {
    const n = Number(sessionStorage.getItem(KEY) ?? 0) || 0;
    const wait = DELAYS[n];
    if (wait === undefined) return null;
    sessionStorage.setItem(KEY, String(n + 1));
    return wait;
  } catch {
    return null; // without storage a reload could loop, so leave it to the button
  }
}
export function clearReloads(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing was stored */
  }
}

/** Last resort: an error in one screen shows a way back instead of a blank page. */
export class CrashGuard extends Component<{ children: ReactNode }, { failed: boolean; updating: boolean }> {
  state = { failed: false, updating: false };
  private timer = 0;
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    if (!isLoadError(e)) return;
    const wait = nextReload();
    if (wait === null) return;
    this.setState({ updating: true });
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => window.location.reload(), wait);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.state.updating)
      return (
        <div className="live-na" role="status">
          <span className="live-na__beats" aria-hidden="true">
            <i />
            <i />
          </span>
          <p className="live-na__title">Getting the latest version…</p>
          <p className="live-na__why">This takes a few seconds.</p>
        </div>
      );
    return (
      <div className="live-na" role="alert">
        <p className="live-na__title">This page couldn't be shown</p>
        <p className="live-na__why">Your account and saved data aren't affected.</p>
        <button type="button" className="btn btn--sm" onClick={() => (clearReloads(), window.location.reload())}>
          Reload
        </button>
      </div>
    );
  }
}
