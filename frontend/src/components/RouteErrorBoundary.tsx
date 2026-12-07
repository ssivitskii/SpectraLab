import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icon";

/**
 * Keeps a rendering error inside one section: navigation and the rest of the shell stay
 * usable instead of the whole page going blank. Remount it per route (key) to reset.
 */
export class RouteErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Section failed to render", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <section className="panel route-error" role="alert" aria-labelledby="route-error-title">
        <h2 id="route-error-title"><Icon name="info" size={20} />Раздел не удалось показать</h2>
        <p>
          Остальные разделы работают. Чаще всего так бывает, когда интерфейс и сервер API
          разных версий: перезапустите приложение и обновите страницу.
        </p>
        <p className="muted"><code>{error.message}</code></p>
        <div className="cluster">
          <button type="button" onClick={() => this.setState({ error: null })}>Повторить</button>
          <Link to="/analysis">Перейти к анализу спектра</Link>
        </div>
      </section>
    );
  }
}
