'use client';

// The plan checkout, shared by the three places that sell a plan — the
// landing, /app/tarifs and the plans dialog — so there is one payment surface,
// not three.
//
// Maketou (every new checkout since 2026-12-13; Chariow before) needs a first
// name and a last name before it opens a cart; the phone is optional.
// `POST /api/payments/checkout` first answers 422 `CUSTOMER_DETAILS_REQUIRED`
// with what the account already knows; the dialog below asks for the rest,
// calls again, and sends the customer to Maketou's hosted page
// (`paymentUrl`), where they pay by card, mobile money or crypto. The
// customer comes back to /paiement/retour, which asks our server — never the
// browser — whether the order is paid.
// In the few countries Maketou covers badly the server opens Chariow's page
// instead (2027-01-02, CHARIOW_COUNTRIES); the phone is then required. The
// customer is never told of the choice.
import { useCallback, useEffect, useState } from 'react';
import { CloseSquare } from 'react-iconly';
import { BrandMark } from '@/components/BrandMark';
import { api, ApiError } from '@/lib/api';
import type { PricingTierId } from '@/lib/pricing-tiers';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { paysOnChariow } from '@/lib/payment-methods';
import { localPhone, PHONE_COUNTRIES } from '@/lib/phone-countries';

/** What the checkout route answers. */
interface CheckoutSession {
  orderId: string;
  sessionId: string | null;
  /** The provider's hosted page. */
  paymentUrl: string | null;
}

/** The payment provider needs a first and a last name before it opens a
 *  checkout (the phone is optional since Maketou, 2026-12-13). The server
 *  answers CUSTOMER_DETAILS_REQUIRED with what the account already knows,
 *  and the dialog asks for the rest. */
export interface CustomerDetails {
  firstName: string;
  lastName: string;
  phone: string;
  country: string;
}

type PromoRefusal = 'PROMO_INVALID' | 'PROMO_NOT_FIRST_PURCHASE';

/** The server's refusal of a promo code, or null for any other failure. */
function promoRefusal(e: unknown): PromoRefusal | null {
  const code = e instanceof ApiError ? e.body.code : null;
  return code === 'PROMO_INVALID' || code === 'PROMO_NOT_FIRST_PURCHASE' ? code : null;
}

interface DetailsStep {
  kind: 'details';
  tier: PricingTierId;
  defaults: CustomerDetails;
  submit: (details: CustomerDetails, promoCode: string) => Promise<boolean | PromoRefusal>;
}

export function usePlanCheckout() {
  const [session, setSession] = useState<DetailsStep | null>(null);
  const [startingTier, setStartingTier] = useState<PricingTierId | null>(null);

  const request = useCallback(
    async (
      tier: PricingTierId,
      customer?: CustomerDetails,
      promoCode?: string,
    ): Promise<boolean | PromoRefusal> => {
      setStartingTier(tier);
      try {
        const body: Record<string, unknown> = { tier };
        if (customer) body.customer = customer;
        if (promoCode) body.promoCode = promoCode;
        const res = await api<CheckoutSession>('/api/payments/checkout', {
          method: 'POST',
          body,
        });
        // The provider's hosted page: take the customer there.
        if (!res.paymentUrl) return false;
        window.location.href = res.paymentUrl;
        return true;
      } catch (e) {
        if (
          e instanceof ApiError &&
          e.status === 422 &&
          e.body.code === 'CUSTOMER_DETAILS_REQUIRED'
        ) {
          const d = (e.body.defaults ?? {}) as Partial<CustomerDetails>;
          setSession({
            kind: 'details',
            tier,
            defaults: {
              firstName: d.firstName ?? '',
              lastName: d.lastName ?? '',
              phone: d.phone ?? '',
              country: d.country ?? 'TG',
            },
            submit: (details, promo) => request(tier, details, promo),
          });
          return true;
        }
        return promoRefusal(e) ?? false;
      } finally {
        setStartingTier(null);
      }
    },
    [],
  );

  const start = useCallback(
    async (tier: PricingTierId) => (await request(tier)) === true,
    [request],
  );
  const close = useCallback(() => setSession(null), []);

  return { session, startingTier, start, close };
}

export function PlanCheckoutFrame({
  session,
  onClose,
}: {
  session: DetailsStep;
  onClose: () => void;
}) {
  return <CustomerDetailsDialog step={session} onClose={onClose} />;
}

// The phone countries and `localPhone` live in lib/phone-countries.ts,
// shared with the checkout route.

function CustomerDetailsDialog({ step, onClose }: { step: DetailsStep; onClose: () => void }) {
  const { t, locale } = useLocale();
  const [form, setForm] = useState<CustomerDetails>(step.defaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [promo, setPromo] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoState, setPromoState] = useState<
    PromoRefusal | { percent: number; fullAmount: number; amount: number } | null
  >(null);

  const countries = PHONE_COUNTRIES.some((c) => c.code === form.country)
    ? PHONE_COUNTRIES
    : [{ code: form.country, dial: '' }, ...PHONE_COUNTRIES];
  const names = (() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      return null;
    }
  })();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const phone = localPhone(form.phone, form.country);
  // The phone is optional (Maketou asks only for the names), but one that
  // was typed must at least look like a number. Chariow cannot do without it.
  const phoneRequired = paysOnChariow(form.country, promo);
  const valid =
    !!form.firstName.trim() &&
    !!form.lastName.trim() &&
    (phone.length >= 6 || (phone.length === 0 && !phoneRequired));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(false);
    const ok = await step.submit({ ...form, phone }, promo.trim());
    // On success the page is already leaving for the payment.
    if (ok !== true) {
      if (ok) setPromoState(ok);
      else setError(true);
      setBusy(false);
    }
  };

  const applyCode = async () => {
    const code = promo.trim();
    if (!code || promoBusy || busy) return;
    setPromoBusy(true);
    setError(false);
    try {
      setPromoState(
        await api<{ percent: number; fullAmount: number; amount: number }>('/api/payments/promo', {
          method: 'POST',
          body: { tier: step.tier, code },
        }),
      );
    } catch (e) {
      const refusal = promoRefusal(e);
      setPromoState(refusal);
      if (!refusal) setError(true);
    } finally {
      setPromoBusy(false);
    }
  };
  const fcfa = (n: number) => n.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US');

  const field =
    'w-full rounded-xl border border-[#ECECF2] bg-white px-3.5 py-3 text-[15px] text-[#17161F] outline-none transition-colors focus:border-[#2948FC]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-details-title"
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#17161F]/45 backdrop-blur-[2px] min-[640px]:items-center min-[640px]:p-6"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="rb-pop-up flex w-full max-w-[440px] flex-col gap-4 rounded-t-[24px] bg-white p-6 min-[640px]:rounded-[24px]"
      >
        <div className="flex items-start justify-between gap-3">
          <span className="flex items-center gap-2.5">
            <BrandMark size="sm" />
            <h2
              id="checkout-details-title"
              className="font-[family-name:var(--font-display)] text-[18px] font-extrabold text-[#17161F]"
            >
              {t('paiement.detailsTitle')}
            </h2>
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('paiement.close')}
            className="flex-shrink-0 rounded-lg p-1 text-[#6B6878] transition-colors hover:bg-[#F2F2F5] hover:text-[#17161F]"
          >
            <CloseSquare set="curved" size={22} primaryColor="currentColor" />
          </button>
        </div>
        <p className="text-[14px] leading-relaxed text-[#3D3B49]">
          {t(phoneRequired ? 'paiement.detailsBodyLocal' : 'paiement.detailsBody')}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#3D3B49]">
            {t('paiement.firstName')}
            <input
              className={field}
              value={form.firstName}
              maxLength={50}
              autoComplete="given-name"
              required
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#3D3B49]">
            {t('paiement.lastName')}
            <input
              className={field}
              value={form.lastName}
              maxLength={50}
              autoComplete="family-name"
              required
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
            />
          </label>
        </div>
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#3D3B49]">
          {t(phoneRequired ? 'paiement.phone' : 'paiement.phoneOptional')}
          <span className="flex gap-2">
            <select
              aria-label={t('paiement.country')}
              className={`${field.replace('w-full', 'w-[46%]')} flex-shrink-0`}
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
            >
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {(names?.of(c.code) ?? c.code) + (c.dial ? ` (+${c.dial})` : '')}
                </option>
              ))}
            </select>
            <input
              className={field.replace('w-full', 'min-w-0 flex-1')}
              value={form.phone}
              inputMode="tel"
              autoComplete="tel-national"
              maxLength={30}
              required={phoneRequired}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </span>
        </label>
        <div className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#3D3B49]">
          <label htmlFor="checkout-promo">{t('paiement.promo')}</label>
          <span className="flex gap-2">
            <input
              id="checkout-promo"
              className={`${field.replace('w-full', 'min-w-0 flex-1')} uppercase`}
              value={promo}
              maxLength={40}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={promoBusy || busy}
              onChange={(e) => {
                setPromo(e.target.value);
                setPromoState(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && promo.trim() && !promoState) {
                  e.preventDefault();
                  void applyCode();
                }
              }}
            />
            <button
              type="button"
              onClick={() => void applyCode()}
              disabled={!promo.trim() || promoBusy || busy}
              className="flex-shrink-0 rounded-xl border border-[#ECECF2] px-4 text-[14px] font-semibold text-[#2948FC] transition-colors hover:bg-[#F2F2F5] disabled:opacity-50"
            >
              {t('paiement.promoApply')}
            </button>
          </span>
          <span role="status" className="font-medium">
            {promoState && typeof promoState === 'object' && (
              <span className="text-[#0A7A3D]">
                {t('paiement.promoOk', {
                  percent: promoState.percent,
                  amount: fcfa(promoState.amount),
                  full: fcfa(promoState.fullAmount),
                })}
              </span>
            )}
            {typeof promoState === 'string' && (
              <span className="text-[#C21F33]">
                {t(promoState === 'PROMO_INVALID' ? 'paiement.promoInvalid' : 'paiement.promoUsed')}
              </span>
            )}
          </span>
        </div>
        {error && (
          <p className="rounded-xl bg-[#FFE4E7] px-4 py-3 text-[13px] text-[#C21F33]">
            {t('paiement.detailsError')}
          </p>
        )}
        <button
          type="submit"
          disabled={!valid || busy}
          className="rounded-xl bg-gradient-to-br from-[#435CFE] via-[#2948FC] to-[#1E36D6] px-5 py-3.5 text-[15px] font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? t('paiement.detailsBusy') : t('paiement.detailsCta')}
        </button>
      </form>
    </div>
  );
}
