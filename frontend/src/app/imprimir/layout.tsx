"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loading } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  const { loading, session } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !session) router.replace("/login");
  }, [loading, session, router]);
  if (loading || !session) return <Loading />;
  return <div className="min-h-screen bg-slate-200 py-6 print:bg-white print:py-0">{children}</div>;
}
