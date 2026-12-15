import { ImageResponse } from "next/og";

/** The app's mark: the word POS, white on near-black. Kept inside the middle 60% so it survives round masks. */
export function iconImage(px: number) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b0b0b",
          color: "#fafafa",
          fontSize: Math.round(px * 0.3),
          fontWeight: 700,
          letterSpacing: Math.round(px * -0.01),
        }}
      >
        POS
      </div>
    ),
    { width: px, height: px },
  );
}
