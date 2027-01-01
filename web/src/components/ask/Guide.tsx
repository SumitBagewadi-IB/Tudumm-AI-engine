// Loads Tudu once the page has settled. If anything goes wrong with it, the page carries on without it.
import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";

const AskTudu = lazy<ComponentType>(() => import("./AskTudu").catch(() => ({ default: () => null })));

class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Guide() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 3_000);
    return () => window.clearTimeout(t);
  }, []);
  return ready ? (
    <Quiet>
      <Suspense fallback={null}>
        <AskTudu />
      </Suspense>
    </Quiet>
  ) : null;
}
