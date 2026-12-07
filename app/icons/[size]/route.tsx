import { ImageResponse } from "next/og";

/**
 * PNG app icons generated at build time: /icons/192, /icons/512, /icons/512-maskable, and
 * /icons/badge (white glyph on transparent: Android's status-bar icon for push notifications).
 */
const VARIANTS = {
  "192": { size: 192, maskable: false, badge: false },
  "512": { size: 512, maskable: false, badge: false },
  "512-maskable": { size: 512, maskable: true, badge: false },
  badge: { size: 96, maskable: false, badge: true },
} as const;

export const dynamicParams = false;
export function generateStaticParams() {
  return Object.keys(VARIANTS).map((size) => ({ size }));
}

export async function GET(_req: Request, { params }: RouteContext<"/icons/[size]">) {
  const { size: key } = await params;
  const v = VARIANTS[key as keyof typeof VARIANTS] ?? VARIANTS["192"];
  const glyph = Math.round(v.size * (v.badge ? 0.8 : v.maskable ? 0.42 : 0.56));
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: v.badge ? "transparent" : "#3b4fd8",
        borderRadius: v.maskable || v.badge ? 0 : v.size * 0.22,
      }}
    >
      {/* Graduation cap */}
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill="none"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" />
        <path d="M22 10v6" />
        <path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />
      </svg>
    </div>,
    { width: v.size, height: v.size },
  );
}
