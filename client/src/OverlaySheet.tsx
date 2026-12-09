import type { ReactNode } from "react";

export function OverlaySheet({ title, onClose, closeLabel = "Close " + title, screen, docked, embedded, compact, adaptive = !compact, id, toolbar, headerActions, bodyKey, children }: {
  title: string;
  onClose?(): void;
  closeLabel?: string;
  screen?: boolean;
  docked?: boolean;
  embedded?: boolean;
  compact?: boolean;
  adaptive?: boolean;
  id?: string;
  toolbar?: ReactNode;
  headerActions?: ReactNode;
  bodyKey?: string;
  children: ReactNode;
}) {
  const Surface = screen ? "main" : "div";
  const classes = embedded ? "embeddedSheet" : docked ? "toolbarInspector overlay open" : compact ? "overlay open compactOverlay" : "overlay open";
  return (
    <Surface id={id} className={classes + (!screen && !embedded && adaptive ? " responsivePanel" : "")} role={screen || embedded ? undefined : "dialog"}
      aria-modal={screen || docked || embedded ? undefined : true} aria-label={title}>
      <div className="sheet panelSheet">
        {(!embedded || toolbar) && <div className="sheetHeader">
          {!embedded && (screen ? <h1>{title}</h1> : <h2>{title}</h2>)}
          {!embedded && (headerActions || onClose) && <div className="sheetHeaderActions">
          {headerActions}
          {onClose && (
            <button type="button" className="toolIcon" title={closeLabel} aria-label={closeLabel} onClick={onClose}>
              {screen ? "←" : "×"}
            </button>
          )}
          </div>}
          {toolbar}
        </div>}
        <div className="sheetBody" tabIndex={docked ? 0 : undefined} key={bodyKey}>{children}</div>
      </div>
    </Surface>
  );
}
