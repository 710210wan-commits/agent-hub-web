import type { ReactNode } from "react";


export function Topbar({
  title,
  menuButton,
  centerControl,
}: {
  title: string;
  menuButton?: ReactNode;
  centerControl?: ReactNode;
}) {
  return (
    <header className="topbar">
      <div className="topbar-leading">
        {menuButton}
        <span className="topbar-title">{title}</span>
      </div>
      {centerControl ?? <div aria-hidden="true" />}
      <div className="topbar-trailing" aria-hidden="true" />
    </header>
  );
}
