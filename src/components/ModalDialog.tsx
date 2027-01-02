import { useEffect, useId, type ReactNode } from 'react';
import { IconClose } from './Icons';

interface ModalDialogProps {
  title: string;
  badge?: string;
  onClose: () => void;
  disableClose?: boolean;
  panelClassName?: string;
  children: ReactNode;
}

export function ModalDialog({
  title,
  badge,
  onClose,
  disableClose = false,
  panelClassName,
  children
}: ModalDialogProps) {
  const titleId = useId();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableClose) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, disableClose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !disableClose) {
          onClose();
        }
      }}
    >
      <div
        className={panelClassName ? `modal-panel ${panelClassName}` : 'modal-panel'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="modal-header">
          <div className="modal-header-text">
            <h2 id={titleId} className="modal-title">
              {title}
            </h2>
            {badge && <span className="meta-pill meta-pill-accent">{badge}</span>}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={disableClose}
            aria-label={`Close ${title}`}
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
