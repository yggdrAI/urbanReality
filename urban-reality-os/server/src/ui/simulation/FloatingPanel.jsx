import './tokens.css';
import './FloatingPanel.css';

/**
 * Unified floating surface for command-center chrome.
 */
export default function FloatingPanel({
  children,
  title,
  subtitle,
  onClose,
  className = '',
  position = 'left',
  size = 'md',
  footer = null,
  'aria-label': ariaLabel,
}) {
  return (
    <aside
      className={`sim-fp sim-fp--${position} sim-fp--${size} ${className}`}
      aria-label={ariaLabel || title || 'Panel'}
    >
      {(title || onClose) && (
        <header className="sim-fp__head">
          <div>
            {title && <div className="sim-fp__title">{title}</div>}
            {subtitle && <div className="sim-fp__sub">{subtitle}</div>}
          </div>
          {onClose && (
            <button type="button" className="sim-fp__close" onClick={onClose} aria-label="Close">
              ×
            </button>
          )}
        </header>
      )}
      <div className="sim-fp__body">{children}</div>
      {footer && <footer className="sim-fp__foot">{footer}</footer>}
    </aside>
  );
}
