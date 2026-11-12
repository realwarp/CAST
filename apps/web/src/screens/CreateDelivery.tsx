import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, type DeliveryInput } from "../api";
import { PageHeader } from "../components/AppShell";
import { ErrorNote, Field } from "../components/ui";

/**
 * Create a delivery. The brief and restricted terms drive requirement
 * checking later, so the form explains what each field is for.
 */

interface FieldErrors {
  [field: string]: string[] | undefined;
}

export function CreateDelivery() {
  const navigate = useNavigate();
  const [form, setForm] = useState<DeliveryInput>({
    name: "",
    recipient: "",
    brief: "",
    notes: "",
  });
  const [restrictedTermsText, setRestrictedTermsText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const set = (patch: Partial<DeliveryInput>) =>
    setForm((f) => ({ ...f, ...patch }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    try {
      const restrictedTerms = restrictedTermsText
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      const delivery = await api.createDelivery({ ...form, restrictedTerms });
      navigate(`/deliveries/${delivery.id}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
        const details = err.details as
          | { fieldErrors?: FieldErrors }
          | undefined;
        if (details?.fieldErrors) setFieldErrors(details.fieldErrors);
      } else {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fieldError = (name: string) =>
    fieldErrors[name]?.length ? (
      <p className="mt-1 text-xs text-blocked">{fieldErrors[name]!.join(" · ")}</p>
    ) : null;

  return (
    <>
      <PageHeader
        title="New delivery"
        intro="Name the handoff, say who it is for, and paste the brief. You can edit all of this later."
      />

      <div className="max-w-[52rem]">
        <ErrorNote error={error} />
        <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-5" noValidate>
          <div className="grid grid-cols-2 gap-5 max-[720px]:grid-cols-1">
            <div>
              <Field label="Delivery name" htmlFor="name" hint="e.g. ACME branding final">
                <input
                  id="name"
                  className="field"
                  value={form.name}
                  onChange={(e) => set({ name: e.target.value })}
                  required
                  maxLength={200}
                  placeholder="ACME branding final"
                />
              </Field>
              {fieldError("name")}
            </div>
            <div>
              <Field label="Recipient" htmlFor="recipient" hint="Who the work is for">
                <input
                  id="recipient"
                  className="field"
                  value={form.recipient}
                  onChange={(e) => set({ recipient: e.target.value })}
                  required
                  maxLength={200}
                  placeholder="ACME Corp"
                />
              </Field>
              {fieldError("recipient")}
            </div>
          </div>

          <Field
            label="Brief"
            htmlFor="brief"
            hint="Paste the agreement, scope, or email thread you were promised against. CAST checks the delivery against this."
          >
            <textarea
              id="brief"
              className="field"
              rows={6}
              value={form.brief ?? ""}
              onChange={(e) => set({ brief: e.target.value })}
              placeholder="Brand refresh including guidelines deck, pricing sheet, proposal, final logo files…"
            />
          </Field>

          <Field
            label="Restricted terms"
            htmlFor="restricted"
            hint="Comma-separated words or phrases that must not appear in the delivered files — old names, confidential markers, draft stamps."
          >
            <input
              id="restricted"
              className="field"
              value={restrictedTermsText}
              onChange={(e) => setRestrictedTermsText(e.target.value)}
              placeholder="draft, confidential, v1"
            />
          </Field>

          <Field label="Notes" htmlFor="notes" hint="Anything you want to keep alongside the delivery.">
            <textarea
              id="notes"
              className="field"
              rows={3}
              value={form.notes ?? ""}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>

          <div className="flex items-center gap-3 pt-1">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Creating…" : "Create delivery"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate("/deliveries")}
              disabled={submitting}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
