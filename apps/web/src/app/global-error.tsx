"use client";

import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-bg p-6 text-text">
        <main role="alert" className="flex max-w-md flex-col items-center gap-3 text-center">
          <h1 className="text-h2 font-semibold">Churn Radar could not start</h1>
          <p className="text-text-2">
            An unexpected error stopped the app from rendering. Try again; nothing was changed.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            className="min-h-touch rounded-control border border-border-strong bg-raised px-3 text-base font-medium md:min-h-7"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
