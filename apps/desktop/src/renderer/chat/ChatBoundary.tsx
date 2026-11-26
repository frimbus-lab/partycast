// A channel view that throws while rendering (data from a server the client cannot show)
// is replaced by a notice with a way to try again, instead of blanking the whole app.

import { Component, Fragment, type ReactNode } from 'react';

import { useI18n } from '../i18n/context';

export function ChatBoundary({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Boundary
      fallback={(retry) => (
        <main id="content" className="main chat" tabIndex={-1}>
          <div className="chat__placeholder" role="alert">
            <p>{t('chat.crashed', { name })}</p>
            <p>
              <button type="button" className="button button--small" onClick={retry}>
                {t('chat.retry')}
              </button>
            </p>
          </div>
        </main>
      )}
    >
      {children}
    </Boundary>
  );
}

interface BoundaryProps {
  readonly fallback: (retry: () => void) => ReactNode;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly failed: boolean;
  /** Bumped by each retry, so the view starts afresh. */
  readonly attempt: number;
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    console.error('A channel view failed to render', error);
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return this.props.fallback(this.retry);
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }

  private readonly retry = (): void => {
    this.setState(({ attempt }) => ({ failed: false, attempt: attempt + 1 }));
  };
}
