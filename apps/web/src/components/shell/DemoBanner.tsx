export function DemoBanner() {
  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="border-b border-border bg-raised px-4 py-2 text-center text-base text-text md:px-6"
    >
      Public demo: read-only, recorded data
    </div>
  );
}
