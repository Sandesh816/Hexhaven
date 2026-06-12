import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application error boundary caught an error', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-full flex items-center justify-center p-6">
        <div className="panel max-w-md p-5 text-center">
          <h1 className="panel-title !px-0 !pt-0">Something went wrong</h1>
          <p className="mb-4 text-sm text-bone-200/70">
            The table state was not changed. Refresh the page or rejoin with the game code.
          </p>
          <button className="btn-brass" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
