import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** Quiet zone around the code, in modules. Scanners need four. */
const MARGIN = 4;

/**
 * A QR code drawn as one SVG path, so it stays sharp on a projector and on paper.
 * Error correction "M" survives a smudged print or a glare spot on a screen.
 */
export function QrCode({ value, label, className = "" }: { value: string; label: string; className?: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(value);
    code.make();
    const n = code.getModuleCount();
    let d = "";
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        if (code.isDark(row, col)) d += `M${col + MARGIN} ${row + MARGIN}h1v1h-1z`;
      }
    }
    return { size: n + MARGIN * 2, path: d };
  }, [value]);

  return (
    <svg className={`qr ${className}`} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
