import { ImageResponse } from "next/og";

export const alt = "Tabsy — Split the spend. Keep the friendship.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#FFB400",
          color: "#14213D",
          padding: 72,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ display: "flex", width: 64, height: 64, borderRadius: 32, overflow: "hidden" }}>
            <div style={{ width: 32, height: 64, background: "#14213D" }} />
            <div style={{ width: 32, height: 64, background: "#FFFFFF" }} />
          </div>
          <div style={{ fontSize: 52, fontWeight: 800, letterSpacing: -1 }}>tabsy</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 84, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2, maxWidth: 900 }}>
            Split the spend. Keep the friendship.
          </div>
          <div style={{ marginTop: 24, fontSize: 32, color: "rgba(20,33,61,0.72)" }}>
            Shared expenses for flatmates, trips and dinners. Settle over UPI.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
