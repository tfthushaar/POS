"use client";

import QRCode from "qrcode";
import { useEffect, useRef } from "react";

export function QrCode({ text, size = 180, label }: { text: string; size?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) void QRCode.toCanvas(ref.current, text, { width: size, margin: 1, color: { dark: "#000000", light: "#ffffff" } });
  }, [text, size]);
  return (
    <div className="qr">
      <canvas ref={ref} role="img" aria-label={label} />
    </div>
  );
}
