import { Component, type ReactNode } from "react";

/** Last resort: an error in one screen shows a way back instead of a blank page. */
export class CrashGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="live-na" role="alert">
        <p className="live-na__title">This page couldn't be shown</p>
        <p className="live-na__why">Your account and saved data aren't affected.</p>
        <button type="button" className="btn btn--sm" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
