"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  demoLoginSupervisor,
  fetchDemoAccounts,
  loginSupervisor,
  markSupervisorVerifiedInTab,
  setSupervisorJwt,
  type DemoAccountCard,
} from "@/lib/supervisorApi";

const FALLBACK_ACCOUNTS: DemoAccountCard[] = [
  {
    id: "SUP-01",
    email: "sarah@shuvoxai.xyz",
    full_name: "Sarah Jenkins",
    role: "SUPPORT_LEAD",
    max_refund_limit: 500,
    demo_password_hint: "sarah123",
  },
  {
    id: "SUP-02",
    email: "marcus@shuvoxai.xyz",
    full_name: "Marcus Vance",
    role: "FINANCE_MANAGER",
    max_refund_limit: 5000,
    demo_password_hint: "marcus123",
  },
  {
    id: "SUP-03",
    email: "alex@shuvoxai.xyz",
    full_name: "Alex Rivera",
    role: "ADMIN",
    max_refund_limit: 25000,
    demo_password_hint: "alex123",
  },
];

export default function SupervisorLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [demoLoadingId, setDemoLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<DemoAccountCard[]>(FALLBACK_ACCOUNTS);

  useEffect(() => {
    fetchDemoAccounts().then((list) => {
      if (list.length > 0) setAccounts(list);
    });
  }, []);

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const auth = await loginSupervisor(email, password);
      setSupervisorJwt(auth.access_token, auth.demo_password_hint || "");
      markSupervisorVerifiedInTab(auth.supervisor.id);
      router.push("/supervisor/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoLogin(account: DemoAccountCard) {
    setError(null);
    setDemoLoadingId(account.id);
    try {
      const auth = await demoLoginSupervisor(account.id);
      setSupervisorJwt(
        auth.access_token,
        auth.demo_password_hint || account.demo_password_hint
      );
      router.push("/supervisor/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed.");
    } finally {
      setDemoLoadingId(null);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-8 text-zinc-100">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-emerald-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Customer Storefront
          </Link>
          <Badge
            variant="outline"
            className="border-emerald-500/40 bg-emerald-500/10 text-[11px] text-emerald-300"
          >
            JWT Bearer Auth · RBAC Tiered Limits
          </Badge>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
          {/* Left: Personal Email + Password Login */}
          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100 md:col-span-6">
            <CardHeader>
              <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <CardTitle className="text-base font-semibold">
                Supervisor Console Sign In
              </CardTitle>
              <p className="text-xs text-zinc-400">
                Sign in with your personal supervisor credentials to review refund evidence, claim tickets, and approve payouts.
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePasswordLogin} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">
                    Work Email
                  </label>
                  <Input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="marcus@shuvoxai.xyz"
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">
                    Personal Password
                  </label>
                  <Input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter personal password..."
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                  />
                </div>

                {error && (
                  <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {submitting ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Sign In with JWT
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Right: 1-Click Demo Login Cards */}
          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100 md:col-span-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                1-Click Demo Supervisor Login
              </CardTitle>
              <p className="text-xs text-zinc-400">
                Open two separate browser tabs and sign into different roles to test{" "}
                <strong className="text-zinc-200">Tiered Approval Limits</strong>,{" "}
                <strong className="text-zinc-200">Soft-Lock Badges</strong>, and{" "}
                <strong className="text-zinc-200">409 Atomic Concurrency Locks</strong>.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3.5 transition hover:border-emerald-500/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-zinc-100">
                          {acc.full_name}
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${
                            acc.role === "FINANCE_MANAGER"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                              : acc.role === "ADMIN"
                              ? "border-purple-500/40 bg-purple-500/10 text-purple-300"
                              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          {acc.role.replace("_", " ")}
                        </Badge>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-400">
                        {acc.email} · pw:{" "}
                        <span className="text-zinc-200">{acc.demo_password_hint}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-400">
                        Approval Limit:{" "}
                        <span className="font-semibold text-emerald-300">
                          Up to ${acc.max_refund_limit.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={demoLoadingId !== null}
                      onClick={() => handleDemoLogin(acc)}
                      className="shrink-0 bg-emerald-600 text-xs text-white hover:bg-emerald-500"
                    >
                      {demoLoadingId === acc.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <>
                          <UserCheck className="mr-1 h-3.5 w-3.5" />
                          Login
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
