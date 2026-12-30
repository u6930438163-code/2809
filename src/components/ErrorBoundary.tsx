import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Wystąpił nieoczekiwany błąd renderowania interfejsu.';
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('SYSTEM 2810 UI ErrorBoundary:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetCacheAndReload = () => {
    try {
      localStorage.removeItem('bastilla_system2810_chat_v1');
    } catch {
      // Ignore storage access errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#07090e] text-slate-100 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg border border-rose-500/40 bg-[#0a0e16] p-6 shadow-2xl space-y-4">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-rose-400">
            SYSTEM 2810 · TRYB AWARYJNY INTERFEJSU
          </div>
          <h1 className="font-display text-lg font-bold text-white">
            Wykryto błąd renderowania aplikacji
          </h1>
          <p className="text-xs leading-relaxed text-slate-300 font-mono break-words border border-slate-800 bg-[#070a10] p-3">
            {this.state.message}
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
            >
              Przeładuj interfejs
            </button>
            <button
              type="button"
              onClick={this.handleResetCacheAndReload}
              className="px-4 py-2 border border-slate-700 hover:border-cyan-400 text-slate-200 hover:text-white font-medium text-xs transition-colors cursor-pointer"
            >
              Wyczyść pamięć podręczną czatu i przeładuj
            </button>
          </div>
        </div>
      </div>
    );
  }
}
