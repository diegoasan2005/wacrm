"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { getSiteUrl } from "@/lib/site-url";
import { hashInviteTokenBrowser } from "@/lib/auth/invite-hash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckCircle, UsersRound } from "lucide-react";
import { BrandMark } from "@/components/auth/brand-mark";

// `useSearchParams` opts the component out of static prerendering
// unless wrapped in Suspense — same pattern as /login.
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

interface PeekOk {
  ok: true;
  account_name: string;
  role: "admin" | "agent" | "viewer";
  expires_at: string;
}
interface PeekFail {
  ok: false;
  reason: "not_found" | "used" | "expired" | "server_error";
}
type PeekResult = PeekOk | PeekFail;

// Message keys per peek failure reason — resolved through `tJoin`
// inside the component. Same mapping as /join/[token]; the two pages
// always phrase a dead invite the same way.
const FAIL_KEY: Record<
  PeekFail["reason"],
  "notFound" | "used" | "expired" | "serverError"
> = {
  not_found: "notFound",
  used: "used",
  expired: "expired",
  server_error: "serverError",
};

function SignupPageInner() {
  const searchParams = useSearchParams();
  // When the user lands here from `/join/<token>` we carry the
  // invite token in the query. Since migration 062 the invitation
  // is bound AT SIGN-UP: the page hashes the token (WebCrypto) into
  // `invite_token_hash` user metadata, and the handle_new_user
  // trigger creates the profile directly in the inviter's account
  // with the invited role. No personal account is created, so the
  // invitee is never an owner, and the role no longer depends on
  // coming back to /join/<token> after email verification — the
  // confirmation email can simply land on /dashboard.
  const inviteToken = searchParams.get("invite");
  const t = useTranslations("SignupPage");
  const tRoles = useTranslations("Settings.roles");
  const tJoin = useTranslations("JoinPage");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  // Peek is display-only (account name + role on the form, warning
  // when the link is dead). Binding itself is decided by the signup
  // trigger from the token hash, so a transient peek failure never
  // blocks a valid invite.
  const [peek, setPeek] = useState<PeekResult | null>(null);
  const supabase = createClient();

  useEffect(() => {
    if (!inviteToken) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/invitations/${encodeURIComponent(inviteToken)}/peek`,
          { cache: "no-store" },
        );
        const body = (await res.json()) as PeekResult;
        if (!cancelled) setPeek(body);
      } catch (err) {
        console.error("[signup] peek error:", err);
        if (!cancelled) setPeek({ ok: false, reason: "server_error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }

    if (password.length < 6) {
      setError(t("passwordTooShort"));
      return;
    }

    setLoading(true);

    // Only an irreversible digest travels as metadata — the role is
    // resolved server-side from the account_invitations row (whose
    // CHECK constraint can never hold 'owner'), so a tampered
    // request cannot elevate anyone. WebCrypto needs a secure
    // context; if it's missing (plain-HTTP LAN deployment), sign-up
    // still proceeds as a normal personal account instead of
    // hanging.
    let inviteTokenHash: string | null = null;
    if (inviteToken) {
      try {
        inviteTokenHash = await hashInviteTokenBrowser(inviteToken);
      } catch (err) {
        console.error("[signup] invite token hash failed:", err);
      }
    }

    // Prefer NEXT_PUBLIC_SITE_URL so the confirmation email always
    // points at the real deployment (a localhost signup must not
    // email a localhost link). /auth/callback exchanges the link for
    // a session and forwards to /dashboard — with the invite bound
    // at sign-up there is no /join round-trip anymore.
    const emailRedirectTo = `${getSiteUrl()}/auth/callback?next=${encodeURIComponent("/dashboard")}`;

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          ...(inviteTokenHash ? { invite_token_hash: inviteTokenHash } : {}),
        },
        emailRedirectTo,
      },
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    // "Confirm email" turned off in Supabase → a session came back
    // immediately. Navigate top-level (not router.push) so the
    // middleware sees the freshly written cookies — same reasoning
    // as /login and /join. Showing the "check your email" card here
    // used to strand the user: they were already signed in, and
    // heading to the app left them as the owner of a personal
    // account with the invite never redeemed.
    if (data.session) {
      window.location.href = "/dashboard";
      return;
    }

    setSuccess(true);
    setLoading(false);
  };

  if (success) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <CheckCircle className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-xl text-foreground">
              {t("checkEmailTitle")}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t.rich("checkEmailDesc", {
                email,
                strong: (chunks) => (
                  <span className="text-foreground">{chunks}</span>
                ),
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* Plain /login, deliberately without the invite token:
                sign-up already consumed the invitation (it shows as
                "used" afterwards), so a login?invite round-trip would
                only end on the join page's "already used" card. */}
            <Link href="/login">
              <Button
                variant="outline"
                className="w-full border-border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {t("backToSignIn")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            {inviteToken ? (
              <UsersRound className="h-6 w-6 text-primary" />
            ) : (
              <BrandMark className="h-8 w-8 object-contain" />
            )}
          </div>
          <CardTitle className="text-xl text-foreground">
            {inviteToken ? t("titleJoin") : t("title")}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {inviteToken ? t("descJoin") : t("desc")}
          </CardDescription>
          {inviteToken && peek?.ok && (
            <p className="text-sm text-muted-foreground">
              {tJoin.rich("joinContext", {
                name: peek.account_name,
                role: tRoles(peek.role),
                account: (chunks) => (
                  <span className="text-primary">{chunks}</span>
                ),
                badge: (chunks) => (
                  <span className="inline-flex items-center gap-1 text-foreground">
                    {chunks}
                  </span>
                ),
              })}
            </p>
          )}
        </CardHeader>
        <CardContent>
          {inviteToken && peek && !peek.ok && (
            <div className="mb-1 rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
              <p className="font-medium">
                {tJoin(`fail.${FAIL_KEY[peek.reason]}Title`)}
              </p>
              <p>{tJoin(`fail.${FAIL_KEY[peek.reason]}Body`)}</p>
            </div>
          )}
          <form onSubmit={handleSignup} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName" className="text-muted-foreground">
                {t("fullNameLabel")}
              </Label>
              <Input
                id="fullName"
                type="text"
                placeholder={t("fullNamePlaceholder")}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-muted-foreground">
                {t("emailLabel")}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t("emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                {t("passwordLabel")}
              </Label>
              <Input
                id="password"
                type="password"
                placeholder={t("passwordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="confirmPassword" className="text-muted-foreground">
                {t("confirmPasswordLabel")}
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                placeholder={t("confirmPasswordPlaceholder")}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {loading ? t("creating") : t("submit")}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t("haveAccount")}{" "}
            <Link
              href={
                inviteToken
                  ? `/login?invite=${encodeURIComponent(inviteToken)}`
                  : "/login"
              }
              className="text-primary hover:text-primary/80"
            >
              {t("signIn")}
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
