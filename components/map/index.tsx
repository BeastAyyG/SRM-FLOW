"use client";

import dynamic from "next/dynamic";
// import { useMemo } from "react";

export const MapView = dynamic(
    () => import("./map-view"),
    {
        loading: () => <div className="h-full w-full bg-[var(--bg-elevated)] animate-pulse flex items-center justify-center text-[var(--text-subtle)]">Loading Map...</div>,
        ssr: false
    }
);
