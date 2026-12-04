import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, LockKeyhole, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../lib/supabaseClient.ts';

type AuthorizationRequest = {
  authorization_id: string;
  client: {
    name: string;
    uri?: string;
    logo_uri?: string;
  };
  redirect_uri: string;
  scope?: string;
};

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Confirm your Open Hours account identity',
  email: 'Share your account email address',
  profile: 'Share your basic profile information',
  phone: 'Share your account phone number',
};

export const OAuthConsentPage: React.FC = () => {
  const [authorizationId, setAuthorizationId] = useState<string | null>(null);
  const [request, setRequest] = useState<AuthorizationRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    let active = true;
    const id = new URLSearchParams(window.location.search).get('authorization_id');
    setAuthorizationId(id);

    if (!id) {
      setError('This authorization link is incomplete. Return to the application that sent you here and try connecting again.');
      return () => { active = false; };
    }
    if (!supabase) {
      setError('Open Hours authentication is not configured on this deployment.');
      return () => { active = false; };
    }

    void (async () => {
      const { data, error: detailsError } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (!active) return;
      if (detailsError || !data) {
        setError(detailsError?.message || 'The authorization request could not be loaded. It may have expired.');
        return;
      }

      if (!('authorization_id' in data)) {
        window.location.replace(data.redirect_url);
        return;
      }

      setRequest(data as AuthorizationRequest);
    })().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load authorization details.');
    });

    return () => { active = false; };
  }, []);

  const scopes = useMemo(
    () => (request?.scope || '').split(/\s+/).filter(Boolean),
    [request?.scope]
  );

  const decide = async (decision: 'approve' | 'deny') => {
    if (!supabase || !authorizationId || busy) return;
    setBusy(decision);
    setError(null);
    try {
      const result = decision === 'approve'
        ? await supabase.auth.oauth.approveAuthorization(authorizationId)
        : await supabase.auth.oauth.denyAuthorization(authorizationId);
      if (result.error) {
        setError(result.error.message);
        setBusy(null);
        return;
      }
      const redirectUrl = result.data?.redirect_url;
      if (!redirectUrl) {
        setError('Supabase did not return the authorization redirect URL. Please try again.');
        setBusy(null);
        return;
      }
      window.location.assign(redirectUrl);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Could not complete the authorization decision.');
      setBusy(null);
    }
  };

  return (
    <main className="min-h-screen bg-[#F5F7F8] px-4 py-10 flex items-center justify-center">
      <section className="w-full max-w-[520px] overflow-hidden rounded-[22px] border border-[#E4E9EC] bg-white shadow-[0_18px_48px_-24px_rgba(20,52,64,0.22)]">
        <div className="border-b border-[#EDF1F2] px-7 py-7 sm:px-9">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#EAF1F2] text-[#1E4A5C]">
              <ShieldCheck size={22} strokeWidth={1.8} />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-[#68818A]">Open Hours security</p>
              <h1 className="mt-0.5 text-[19px] font-semibold tracking-tight text-[#152F39]">Connect an application</h1>
            </div>
          </div>
          <p className="mt-5 text-[13.5px] leading-6 text-[#5C6F76]">
            Review this request before allowing an external application to connect to your Open Hours account.
          </p>
        </div>

        <div className="px-7 py-7 sm:px-9">
          {error && (
            <div role="alert" className="mb-5 rounded-[12px] border border-[#F4C7C4] bg-[#FFF5F4] p-3.5 text-[13px] leading-5 text-[#9C302A]">
              {error}
            </div>
          )}

          {request ? (
            <>
              <div className="rounded-[15px] border border-[#E5EBED] bg-[#FAFCFC] p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#1E4A5C] text-white">
                    <LockKeyhole size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#7A8D93]">Requesting application</p>
                    <h2 className="mt-1 break-words text-[16px] font-semibold text-[#152F39]">{request.client?.name || 'Unknown application'}</h2>
                    {request.client?.uri && (() => {
                      try {
                        const clientUrl = new URL(request.client.uri);
                        if (clientUrl.protocol !== 'https:' && clientUrl.protocol !== 'http:') return null;
                        return (
                          <a href={clientUrl.toString()} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 break-all text-[12px] text-[#527581] hover:text-[#1E4A5C]">
                            {clientUrl.toString()}<ArrowUpRight size={12} />
                          </a>
                        );
                      } catch {
                        return null;
                      }
                    })()}
                  </div>
                </div>
              </div>

              <div className="mt-6">
                <h3 className="text-[13px] font-semibold text-[#233C45]">Information requested</h3>
                <ul className="mt-3 space-y-2.5">
                  {scopes.length > 0 ? scopes.map((scope) => (
                    <li key={scope} className="flex items-start gap-2.5 text-[13px] leading-5 text-[#52676F]">
                      <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#3B7A68]" />
                      <span>{SCOPE_LABELS[scope] || scope}</span>
                    </li>
                  )) : (
                    <li className="text-[13px] text-[#667B82]">No additional identity scopes were requested.</li>
                  )}
                </ul>
              </div>

              <div className="mt-6 rounded-[13px] bg-[#F4F7F7] p-4">
                <p className="text-[12.5px] leading-5 text-[#52676F]">
                  The MCP connection uses your existing Open Hours account and role. Access to dashboard modules and records remains limited by your assigned role and the dashboard's permission rules.
                </p>
                <p className="mt-2 break-all text-[11px] text-[#819299]">Redirect destination: {request.redirect_uri}</p>
              </div>

              <div className="mt-7 flex flex-col-reverse gap-2.5 sm:flex-row">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void decide('deny')}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[11px] border border-[#D8E0E3] bg-white text-[13px] font-semibold text-[#52676F] transition-colors hover:bg-[#F8FAFA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <XCircle size={15} />
                  {busy === 'deny' ? 'Declining…' : 'Decline'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void decide('approve')}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[11px] bg-[#1E4A5C] text-[13px] font-semibold text-white transition-colors hover:bg-[#173B49] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ShieldCheck size={15} />
                  {busy === 'approve' ? 'Authorizing…' : 'Approve access'}
                </button>
              </div>
            </>
          ) : !error ? (
            <div className="py-8 text-center text-[13px] text-[#667B82]">Loading authorization request…</div>
          ) : (
            <div className="pt-1">
              <p className="text-[12px] leading-5 text-[#667B82]">For your safety, only approve requests that you started yourself.</p>
              <button
                type="button"
                onClick={() => window.location.assign('/')}
                className="mt-5 h-10 rounded-[10px] bg-[#1E4A5C] px-5 text-[13px] font-semibold text-white hover:bg-[#173B49]"
              >
                Return to Open Hours
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
};
