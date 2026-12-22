import { Component } from 'react';

/** Something failed to load: says so and offers another try. */
export function Problem({ children = 'Could not reach your server.', onRetry }) {
  return (
    <div className="empty" role="alert">
      <p>{children}</p>
      {onRetry && (
        <button className="btn btn-glass sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Keeps a crash in one screen from blanking the whole window. */
export class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page" style={{ paddingTop: 'var(--topbar)' }}>
        <Problem onRetry={() => this.setState({ error: null })}>Something went wrong on this screen.</Problem>
        <div className="empty" style={{ paddingTop: 0 }}>
          <button className="btn btn-ghost sm" onClick={() => (location.hash = '#/')}>
            Go to Home
          </button>
        </div>
      </div>
    );
  }
}
