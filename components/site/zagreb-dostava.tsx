import { Zap } from "lucide-react";

import { zagrebDostava } from "@/lib/dostava";
import { cn } from "@/lib/utils";

/** Istaknuti red "Zagreb: dostava unutar 24 sata" — stoji uz opći rok (2–5 dana). */
export function ZagrebDostava({ en = false, className }: { en?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-semibold text-[#e8ff3c]", className)}>
      <Zap aria-hidden className="h-[14px] w-[14px] shrink-0" strokeWidth={2} />
      {zagrebDostava(en)}
    </span>
  );
}
