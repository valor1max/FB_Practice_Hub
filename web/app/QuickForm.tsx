// ============================================================================
// web/app/QuickForm.tsx — the shared write form every module page uses.
// ============================================================================
"use client";
// WHY THIS EXISTS: AddPersonForm was the worked example. The README's plan was
// "copy it and swap the fields" for PTO, ledger, competency, idea responses,
// opportunities, certs and clearances. By the third copy the only thing that
// changed was the FIELD LIST, so the field list became data and the form
// became one component. AddPersonForm stays as the annotated original.
//
// What it keeps from AddPersonForm, deliberately:
//   * collapsed until wanted (the page's focus stays on the data)
//   * the API's own error message shown inline, next to the form
//   * a disabled button while saving (no double-submit duplicates)
//   * router.refresh() on success, so the server component re-fetches
//
// The `action` prop is a SERVER ACTION with a fixed API path (see
// lib/write.ts for why it is never a generic "post anywhere" function).

import { useState } from "react";
import { useRouter } from "next/navigation";

export type Option = { value: string; label: string };

export type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "url" | "date" | "number" | "select" | "textarea" | "checkbox";
  options?: Option[];
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  min?: number;
  max?: number;
  /** One line under the input: what the field is for, or a format. */
  hint?: string;
};

type Result = { ok: true } | { ok: false; error: string };

export default function QuickForm({
  trigger,
  submitLabel,
  fields,
  action,
  intro,
}: {
  /** Text on the collapsed button, e.g. "Log PTO". */
  trigger: string;
  /** Text on the submit button — says what will happen, never "Submit". */
  submitLabel: string;
  fields: Field[];
  action: (values: Record<string, string>) => Promise<Result>;
  /** Optional sentence at the top of the open form. */
  intro?: string;
}) {
  // Initial values come from the field specs, so a reset is one call.
  const initial = () =>
    Object.fromEntries(
      fields.map((f) => [
        f.name,
        f.defaultValue ?? (f.type === "checkbox" ? "false" : f.type === "select" && f.required ? f.options?.[0]?.value ?? "" : ""),
      ]),
    );

  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const router = useRouter();

  function set(name: string, value: string) {
    setValues((v) => ({ ...v, [name]: value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const result = await action(values);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setValues(initial());
      setOpen(false);
      setSaved(true);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <div className="quickform-closed">
        {/* Reset to the CURRENT field defaults on open: an edit form's
            defaults change after a save + refresh, and the values from the
            previous opening would otherwise reappear. */}
        <button className="btn" onClick={() => { setValues(initial()); setOpen(true); setSaved(false); }}>
          {trigger}
        </button>
        {/* A quiet confirmation: the refreshed table is the real feedback,
            but "did that work?" deserves a direct answer too. */}
        {saved && <span className="muted"> Saved.</span>}
      </div>
    );
  }

  return (
    <form className="panel" onSubmit={submit}>
      {intro && <p className="muted" style={{ marginTop: 0 }}>{intro}</p>}
      <div className="fields">
        {fields.map((f, i) => {
          const id = `qf-${f.name}`;
          const common = {
            id,
            required: f.required,
            autoFocus: i === 0,
          };
          return (
            <div className={`field${f.type === "textarea" ? " wide" : ""}`} key={f.name}>
              {f.type === "checkbox" ? (
                <label className="check">
                  <input
                    type="checkbox"
                    id={id}
                    checked={values[f.name] === "true"}
                    onChange={(e) => set(f.name, e.target.checked ? "true" : "false")}
                  />{" "}
                  {f.label}
                </label>
              ) : (
                <>
                  <label htmlFor={id}>
                    {f.label}
                    {!f.required && <span className="muted"> (optional)</span>}
                  </label>
                  {f.type === "select" ? (
                    <select {...common} value={values[f.name]} onChange={(e) => set(f.name, e.target.value)}>
                      {/* Optional selects need an explicit "none" choice. */}
                      {!f.required && <option value="">—</option>}
                      {f.options?.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea
                      {...common}
                      rows={3}
                      value={values[f.name]}
                      placeholder={f.placeholder}
                      onChange={(e) => set(f.name, e.target.value)}
                    />
                  ) : (
                    <input
                      {...common}
                      type={f.type ?? "text"}
                      min={f.min}
                      max={f.max}
                      value={values[f.name]}
                      placeholder={f.placeholder}
                      onChange={(e) => set(f.name, e.target.value)}
                    />
                  )}
                </>
              )}
              {f.hint && <small className="muted">{f.hint}</small>}
            </div>
          );
        })}
      </div>
      {error && <p className="field-error">{error}</p>}
      <div className="actions">
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Saving…" : submitLabel}
        </button>
        <button className="btn quiet" type="button" onClick={() => { setOpen(false); setError(null); }}>
          Cancel
        </button>
      </div>
    </form>
  );
}
