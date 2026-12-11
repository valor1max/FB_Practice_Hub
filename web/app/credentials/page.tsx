// ============================================================================
// Credentials — certifications and clearances.
// ============================================================================
// ORDER = URGENCY again: certs that need action first, then the full register,
// then the catalog (reference), then clearances.
//
// CLEARANCES ARE OPTIONAL ON THIS PAGE. Without the clearance role the API
// answers 401 for that one endpoint — by design. So the clearances fetch is
// handled on its own (not inside the Promise.all), and the page renders a
// plain "you need the clearance role" note instead of failing entirely. That's
// the one place in the console where partial data is the right answer.

import Link from "next/link";
import {
  fetchCerts,
  fetchCertHolders,
  fetchCatalog,
  fetchClearances,
  fetchPeople,
  type Clearance,
  type PersonCert,
} from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import QuickForm from "../QuickForm";
import { recordCert, setClearance, runExpiryCheck } from "./actions";
import FilterTable from "@/app/FilterTable";
import CertFile from "./CertFile";
import { isUuid } from "@/lib/write";

export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, "red" | "amber" | "green" | "neutral"> = {
  expired: "red",
  expiring: "amber",
  delta: "amber",
  current: "green",
};

const LEVEL_LABEL: Record<string, string> = {
  none: "None",
  public_trust: "Public Trust",
  secret: "Secret",
  ts: "TS",
  ts_sci: "TS/SCI",
};

function daysLabel(days: number | null): string {
  if (days === null) return "";
  if (days < 0) return ` (${-days}d ago)`;
  return ` (${days}d)`;
}

/** Statuses that mean the person actually holds the cert today. */
const HELD = new Set(["current", "delta", "expiring"]);

/** The Proof cell: attached file (view / replace / delete) or an Attach button. */
function Proof({ c }: { c: PersonCert }) {
  return (
    <CertFile
      info={{
        id: c.id,
        label: `${c.full_name} · ${c.vendor} ${c.cert}`,
        fileName: c.file_name,
        fileType: c.file_type,
        fileSize: c.file_size,
        uploadedAt: c.file_uploaded_at,
      }}
    />
  );
}

export default async function CredentialsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // ?cert=<catalog id> answers "who has this cert?". Next 16: a Promise.
  const rawCert = (await searchParams).cert;
  const certFilter = typeof rawCert === "string" && isUuid(rawCert) ? rawCert : null;
  try {
    const [certs, catalog, people, holders] = await Promise.all([
      fetchCerts(),
      fetchCatalog(),
      fetchPeople(),
      certFilter ? fetchCertHolders(certFilter) : Promise.resolve(null),
    ]);
    const filtered = certFilter ? catalog.find((c) => c.id === certFilter) ?? null : null;
    const heldCount = holders?.filter((h) => HELD.has(h.status)).length ?? 0;

    let clearances: Clearance[] | null = null;
    let clearanceNote: string | null = null;
    try {
      clearances = await fetchClearances();
    } catch (e) {
      clearanceNote = e instanceof Error ? e.message : String(e);
    }

    const needsAction = certs.filter((c) => c.status === "expired" || c.status === "expiring" || c.status === "delta");
    const register = certs.filter((c) => !needsAction.includes(c));

    const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));
    const certOptions = catalog.map((c) => ({ value: c.id, label: `${c.vendor} ${c.name}` }));

    return (
      <>
        <PageHead
          title="Credentials"
          blurb="Certifications that keep people billable, and the clearances that open the door."
        />

        <QuickForm
          trigger="Record a certification"
          submitLabel="Save certification"
          intro="One row per person and cert: recording it again updates the existing row."
          action={recordCert}
          fields={[
            { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
            { name: "cert_id", label: "Certification", type: "select", required: true, options: certOptions },
            {
              name: "status", label: "Status", type: "select", required: true,
              options: ["current", "in_progress", "interested", "suggested", "delta", "expiring", "expired"]
                .map((s) => ({ value: s, label: s.replace("_", " ") })),
            },
            { name: "earned_on", label: "Earned on", type: "date" },
            { name: "expires_on", label: "Expires on", type: "date", hint: "Blank = computed from the catalog's validity." },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />

        <h2 id="holders">Who holds a certification</h2>
        <form className="holders-form" action="/credentials#holders" method="get">
          <label htmlFor="cert-filter" className="muted">Certification</label>
          <select id="cert-filter" name="cert" defaultValue={certFilter ?? ""} required>
            <option value="" disabled>Choose a certification…</option>
            {catalog.map((c) => (
              <option key={c.id} value={c.id}>{c.vendor} {c.name}</option>
            ))}
          </select>
          <button type="submit" className="btn small">Show holders</button>
          {certFilter && <Link href="/credentials" className="small">Clear</Link>}
        </form>
        {holders && (
          holders.length === 0 ? (
            <Empty>Nobody has a record for {filtered ? `${filtered.vendor} ${filtered.name}` : "that certification"}.</Empty>
          ) : (
            <>
              <p className="muted small">
                {heldCount} {heldCount === 1 ? "person holds" : "people hold"}{" "}
                {filtered ? `${filtered.vendor} ${filtered.name}` : "it"} (current, delta or expiring)
                {holders.length > heldCount && <>; {holders.length - heldCount} more working toward it or lapsed</>}.
              </p>
              <FilterTable>
                <thead>
                  <tr><th>Person</th><th>Status</th><th>Earned</th><th>Expires</th><th>Proof</th></tr>
                </thead>
                <tbody>
                  {holders.map((c) => (
                    <tr key={c.id}>
                      <td>{c.full_name}</td>
                      <td><Tag tone={STATUS_TONE[c.status] ?? "neutral"}>{c.status.replace("_", " ")}</Tag></td>
                      <td>{shortDate(c.earned_on)}</td>
                      <td>{c.expires_on ? <>{shortDate(c.expires_on)}{daysLabel(c.days_left)}</> : <span className="muted">doesn&apos;t expire</span>}</td>
                      <td><Proof c={c} /></td>
                    </tr>
                  ))}
                </tbody>
              </FilterTable>
            </>
          )
        )}

        <h2>Needs action</h2>
        {needsAction.length === 0 ? (
          <Empty>Every certification on file is current.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr><th>Person</th><th>Certification</th><th>Status</th><th>Expiry</th><th>Notes</th><th>Proof</th></tr>
            </thead>
            <tbody>
              {needsAction.map((c) => (
                <tr key={c.id}>
                  <td>{c.full_name}</td>
                  <td>{c.vendor} {c.cert}</td>
                  <td><Tag tone={STATUS_TONE[c.status] ?? "neutral"}>{c.status}</Tag></td>
                  <td>{shortDate(c.expires_on)}{daysLabel(c.days_left)}</td>
                  <td className="muted">{c.notes || "—"}</td>
                  <td><Proof c={c} /></td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
        <QuickForm
          trigger="Run expiry check now"
          submitLabel="Run expiry check"
          intro="Marks certs expiring within 90 days as 'expiring' and past-date certs as 'expired'. The cluster runs this nightly; it's safe to run any time."
          action={runExpiryCheck}
          fields={[]}
        />

        <h2>Register</h2>
        {register.length === 0 ? (
          <Empty>No certifications recorded yet.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr><th>Person</th><th>Certification</th><th>Status</th><th>Earned</th><th>Expires</th><th>Proof</th></tr>
            </thead>
            <tbody>
              {register.map((c) => (
                <tr key={c.id}>
                  <td>{c.full_name}</td>
                  <td>{c.vendor} {c.cert}</td>
                  <td><Tag tone={STATUS_TONE[c.status] ?? "neutral"}>{c.status.replace("_", " ")}</Tag></td>
                  <td>{shortDate(c.earned_on)}</td>
                  <td>{c.expires_on ? shortDate(c.expires_on) : <span className="muted">doesn&apos;t expire</span>}</td>
                  <td><Proof c={c} /></td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Catalog</h2>
        {catalog.length === 0 ? (
          <Empty>The catalog is empty.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr><th>Certification</th><th>Why it matters</th><th>Valid for</th><th>Holders</th></tr>
            </thead>
            <tbody>
              {catalog.map((c) => (
                <tr key={c.id}>
                  <td>{c.vendor} {c.name}</td>
                  <td>{c.business_driver || "—"}</td>
                  <td>{c.valid_months ? `${c.valid_months} months` : "No expiry"}</td>
                  {/* Zero holders of a cert a pursuit needs is a staffing risk;
                      the word says it, the color reinforces it. */}
                  <td>
                    {c.holders === 0 ? <Tag tone="amber">none</Tag>
                      : <Link href={`/credentials?cert=${c.id}#holders`} title="Show who holds it">{c.holders}</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Clearances</h2>
        {clearances === null ? (
          <div className="queue-empty">
            Clearance details need the clearance role. Add <code>clearance</code> to{" "}
            <code>DEV_ROLES</code> in <code>web/.env.local</code> (later: your Keycloak roles).
            <br />
            <small className="muted">{clearanceNote}</small>
          </div>
        ) : (
          <>
            <QuickForm
              trigger="Set a clearance"
              submitLabel="Save clearance"
              intro="Requires both the lead and clearance roles. Saving replaces the person's current record."
              action={setClearance}
              fields={[
                { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
                {
                  name: "level", label: "Level", type: "select", required: true,
                  options: Object.entries(LEVEL_LABEL).map(([value, label]) => ({ value, label })),
                },
                { name: "investigation_date", label: "Investigation date", type: "date" },
                { name: "reinvestigation_due", label: "Reinvestigation due", type: "date" },
                { name: "facility_access", label: "Facility access", placeholder: "PENT, NMCSD", hint: "Comma-separated site codes." },
                { name: "has_poly", label: "Polygraph", type: "checkbox" },
              ]}
            />
            {clearances.length === 0 ? (
              <Empty>No clearances on file.</Empty>
            ) : (
              <FilterTable>
                <thead>
                  <tr><th>Person</th><th>Level</th><th>Reinvestigation due</th><th>Facilities</th></tr>
                </thead>
                <tbody>
                  {clearances.map((c) => (
                    <tr key={c.person_id}>
                      <td>{c.full_name}</td>
                      <td>{LEVEL_LABEL[c.level] ?? c.level}{c.has_poly ? " + poly" : ""}</td>
                      <td>
                        {/* Under 90 days: start the paperwork now. Losing a
                            billable seat to a lapsed investigation is the
                            failure this column exists to prevent. */}
                        {c.days_to_reinvestigation !== null && c.days_to_reinvestigation < 90 ? (
                          <Tag tone="amber">{shortDate(c.reinvestigation_due)}{daysLabel(c.days_to_reinvestigation)}</Tag>
                        ) : (
                          shortDate(c.reinvestigation_due)
                        )}
                      </td>
                      <td>{c.facility_access.length ? c.facility_access.join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </FilterTable>
            )}
          </>
        )}
      </>
    );
  } catch (e) {
    return (
      <>
        <PageHead title="Credentials" blurb="Certifications and clearances." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
