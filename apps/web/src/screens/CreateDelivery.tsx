import { useRef, useState } from "react";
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
  const nameRef = useRef<HTMLInputElement>(null);
  const recipientRef = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<DeliveryInput>) =>
    setForm((f) => ({ ...f, ...patch }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    // Required fields are checked here first, so a person never sees raw server text for an empty box.
    const missing: FieldErrors = {};
    if (form.name.trim().length === 0) missing.name = ["Enter a delivery name."];
    if (form.recipient.trim().length === 0) missing.recipient = ["Enter who this delivery is for."];
    if (missing.name || missing.recipient) {
      setFieldErrors(missing);
      (missing.name ? nameRef : recipientRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setFieldErrors({});
    try {
      const restrictedTerms = restrictedTermsText
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      const delivery = await api.createDelivery({
        ...form,
        name: form.name.trim(),
        recipient: form.recipient.trim(),
        restrictedTerms,
      });
      navigate(`/deliveries/${delivery.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        // Server-side validation text is for developers; say it plainly and flag the fields.
        const details = err.details as { fieldErrors?: FieldErrors } | undefined;
        const bad: FieldErrors = {};
        for (const key of Object.keys(details?.fieldErrors ?? {})) {
          bad[key] = ["Check this field. It is empty or too long."];
        }
        setFieldErrors(bad);
        setError(new Error("The delivery was not created. Check the fields marked below."));
      } else if (err instanceof ApiError) {
        setError(err);
      } else {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fieldError = (name: string) =>
    fieldErrors[name]?.length ? (
      <p id={`${name}-error`} className="mt-1 text-xs text-blocked">{fieldErrors[name]!.join(" · ")}</p>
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
              <Field label="Delivery name (required)" htmlFor="name" hint="A short name you will recognise">
                <input
                  id="name"
                  ref={nameRef}
                  aria-required="true"
                  aria-invalid={fieldErrors.name?.length ? true : undefined}
                  aria-describedby={fieldErrors.name?.length ? "name-error" : undefined}
                  className="field"
                  value={form.name}
                  onChange={(e) => set({ name: e.target.value })}
                  required
                  maxLength={200}
                  placeholder="e.g. ACME branding final"
                />
              </Field>
              {fieldError("name")}
            </div>
            <div>
              <Field label="Recipient (required)" htmlFor="recipient" hint="Who the work is for">
                <input
                  id="recipient"
                  ref={recipientRef}
                  aria-required="true"
                  aria-invalid={fieldErrors.recipient?.length ? true : undefined}
                  aria-describedby={fieldErrors.recipient?.length ? "recipient-error" : undefined}
                  className="field"
                  value={form.recipient}
                  onChange={(e) => set({ recipient: e.target.value })}
                  required
                  maxLength={200}
                  placeholder="e.g. ACME Corp"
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
              placeholder="e.g. Brand refresh including guidelines deck, pricing sheet, proposal, final logo files…"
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
              placeholder="e.g. draft, confidential, v1"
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
