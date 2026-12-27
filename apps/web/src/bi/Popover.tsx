// A small menu or panel that opens under the control that opened it, drawn at the top of the page
// so scrolling boxes do not clip it. Escape, a click outside or onClose closes it.
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export function Popover({ anchor, onClose, children, width = 240, className }: { anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode; width?: number; className?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; up: boolean } | null>(null);
  useLayoutEffect(() => {
    const at = anchor.current?.getBoundingClientRect();
    if (!at) return;
    const height = panel.current?.offsetHeight ?? 200;
    const up = at.bottom + height + 12 > window.innerHeight && at.top > height + 12;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, at.left));
    setPlace({ left, top: up ? at.top - height - 6 : at.bottom + 6, up });
  }, [anchor, width]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [anchor, onClose]);
  return createPortal(
    <motion.div
      ref={panel}
      className={`bi-popover ${className ?? ""}`}
      style={{ width, left: place?.left ?? -9999, top: place?.top ?? -9999 }}
      initial={{ opacity: 0, y: place?.up ? 4 : -4, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 520, damping: 36 }}
    >
      {children}
    </motion.div>,
    document.body,
  );
}

export function MenuItem({ children, onClick, active, disabled, title }: { children: ReactNode; onClick: () => void; active?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button className={`bi-menu-item ${active ? "active" : ""}`} role="menuitemradio" aria-checked={active} onClick={onClick} disabled={disabled} title={title}>
      <span className="bi-menu-check">{active ? "✓" : ""}</span>
      {children}
    </button>
  );
}
