// ============================================================================
// web/app/credentials/CertFile.tsx — the "Proof" cell: a cert's attached file.
// ============================================================================
"use client";
// In the table the cell says whether proof is attached ("Attached" / "None",
// so FilterTable can show-matching on it). Clicking opens a viewer with the
// image or PDF itself, plus Replace, Download and Delete. With nothing
// attached, the button picks a file and uploads it straight away.
//
// The bytes go to /credentials/files/<id> (a route handler on this server),
// never to the API directly: the browser has no API credentials, by design.
// After any change, router.refresh() re-renders the server page so every
// table on it agrees.
//
// The viewer is rendered ONLY while open. Closed, the cell holds nothing but
// its tag, so FilterTable reads "Attached" as the cell's value and no image
// or PDF is fetched until someone asks to see it.

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export type CertFileInfo = {
  id: string;            // the person_certs row
  label: string;         // "Lena Kowalski · ServiceNow CSA", for the viewer title
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
  uploadedAt: string | null;
};

const ACCEPT = "application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg";
const MAX_BYTES = 10 * 1024 * 1024;

function size(n: number | null): string {
  if (n === null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default function CertFile({ info }: { info: CertFileInfo }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<null | "upload" | "delete">(null);
  const [error, setError] = useState<string | null>(null);

  const url = `/credentials/files/${info.id}`;
  // The upload time busts the browser's cache after a Replace.
  const viewUrl = `${url}?v=${encodeURIComponent(info.uploadedAt ?? "")}`;
  const attached = info.fileName !== null;

  async function upload(file: File) {
    setError(null);
    if (file.size > MAX_BYTES) return setError("That file is larger than 10 MB.");
    setBusy("upload");
    try {
      const res = await fetch(url, {
        method: "PUT",
        // Header values must be ASCII; the route decodes this.
        headers: { "X-File-Name": encodeURIComponent(file.name) },
        body: file,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? `Upload failed (${res.status})`);
        setOpen(true); // the viewer is where the error is shown
        return;
      }
      router.refresh();
    } catch {
      setError("Upload failed. Is the console still running?");
    } finally {
      setBusy(null);
      if (picker.current) picker.current.value = ""; // same file can be picked again
    }
  }

  async function remove() {
    if (!confirm(`Delete ${info.fileName}? This can't be undone.`)) return;
    setError(null);
    setBusy("delete");
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        const j = await res.json().catch(() => ({}));
        return setError(j.error ?? `Delete failed (${res.status})`);
      }
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <input
        ref={picker}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      {attached ? (
        <button type="button" className="link-button proof-link" onClick={() => { setError(null); setOpen(true); }}>
          <span className="tag green">Attached</span>
        </button>
      ) : (
        <button type="button" className="btn small quiet" disabled={busy !== null} onClick={() => picker.current?.click()}>
          {busy === "upload" ? "Uploading…" : "Attach"}
        </button>
      )}

      {open && (
      <dialog
        // Mounting it is opening it: showModal gives focus trapping, Esc and a backdrop.
        ref={(d) => { if (d && !d.open) d.showModal(); }}
        className="proof-dialog"
        aria-label={`Proof: ${info.label}`}
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
        <div className="proof-head">
          <div>
            <strong>{info.label}</strong>
            {attached && (
              <div className="muted small">
                {info.fileName} · {size(info.fileSize)}
                {info.uploadedAt && <> · added {new Date(info.uploadedAt).toLocaleDateString()}</>}
              </div>
            )}
          </div>
          <button type="button" className="btn small quiet" onClick={() => setOpen(false)}>Close</button>
        </div>

        {attached && (
          <div className="proof-view">
            {info.fileType === "application/pdf" ? (
              <iframe src={viewUrl} title={info.fileName ?? "Certificate"} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- a private, per-request file; next/image would cache and resize it
              <img src={viewUrl} alt={`Certificate: ${info.label}`} />
            )}
          </div>
        )}

        {error && <p className="field-error" role="alert">{error}</p>}

        <div className="proof-actions">
          <button type="button" className="btn small" disabled={busy !== null} onClick={() => picker.current?.click()}>
            {busy === "upload" ? "Uploading…" : attached ? "Replace file" : "Choose a file"}
          </button>
          {attached && (
            <>
              <a className="btn small quiet" href={`${url}?download=1`} download>Download</a>
              <button type="button" className="btn small quiet danger" disabled={busy !== null} onClick={remove}>
                {busy === "delete" ? "Deleting…" : "Delete file"}
              </button>
            </>
          )}
          <span className="muted small">PDF, PNG or JPEG, up to 10 MB.</span>
        </div>
      </dialog>
      )}
    </>
  );
}
