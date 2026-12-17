import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-[520px] flex-col items-start gap-4 px-4 py-24 sm:px-8">
      <p className="text-[13px] font-medium text-[var(--text-muted)]">Error 404</p>
      <h1 className="text-[28px] leading-tight text-[var(--text-primary)]">
        That page does not exist.
      </h1>
      <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
        The link may be old, or the load it pointed to was never created on this server. Shipments
        and receipts are listed on the dispatch board.
      </p>
      <div className="flex flex-wrap gap-2 pt-2">
        <Link to="/dispatch">
          <Button variant="primary">Open shipments</Button>
        </Link>
        <Link to="/">
          <Button variant="secondary">Back to home</Button>
        </Link>
      </div>
    </div>
  );
}
