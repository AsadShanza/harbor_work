import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected studio error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Studio ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed && typeof parsed.error === 'string') {
          friendly = `Database operation (${parsed.operationType}) failed: ${parsed.error}`;
        }
      } catch {
        // Use raw message
      }

      return (
        <div className="min-h-screen bg-[#0B1229] text-[#DCE1FF] flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl bg-[#181E36] border border-[#424656] p-6 flex flex-col gap-4">
            <div className="flex items-center gap-3 text-[#FFB4AB]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="font-display text-xl font-bold text-[#DCE1FF]">
                Studio connection interrupted
              </h2>
            </div>
            <p className="text-sm text-[#C2C6D8] leading-relaxed break-words">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-sm font-semibold hover:bg-[#0054D6] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF]"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reload Studio</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
