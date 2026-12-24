import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-sm font-semibold text-brand-600">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-ink-600">
        This page does not exist, or the interview belongs to a different browser.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex rounded-md bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-700"
      >
        Back to my interviews
      </Link>
    </div>
  );
}
