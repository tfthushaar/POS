import { Suspense } from "react";
import Setup from "@/components/Setup";

export default function SetupPage() {
  return (
    <Suspense>
      <Setup />
    </Suspense>
  );
}
