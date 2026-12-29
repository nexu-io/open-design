import { Button } from 'open-design-ui/button';
import { Component, type ReactNode } from 'react';

// An optional voice download must never take down the workspace.
export class VoiceBoundary extends Component<{ children: ReactNode; onFailure: () => void; retryLabel?: string }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.retryLabel) return null;
    return (
      <Button type="button" size="sm" data-testid="voice-retry" style={{ position: 'fixed', right: 24, bottom: 72, zIndex: 50 }}
        onClick={() => this.setState({ failed: false })}>
        {this.props.retryLabel}
      </Button>
    );
  }
}
