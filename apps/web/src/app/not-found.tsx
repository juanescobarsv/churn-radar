import Link from "next/link";
import { EmptyState } from "@/components/ui";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <EmptyState
      title="This page could not be found"
      description="The link may be wrong, or the account or ticket does not exist in the synthetic dataset."
      action={
        <Link
          href="/"
          className="inline-flex min-h-touch items-center text-accent hover:underline md:min-h-7"
        >
          Back to the dashboard
        </Link>
      }
    />
  );
}
