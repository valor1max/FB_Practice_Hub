# Deploying PracticeOps with failover, at minimum cost

Everything in this directory is free software on hardware you own. The only
recurring costs are electricity and, if you want it, a few cents a month of
offsite backup storage that usually fits inside a free tier.

## What failover you get, and from what

| Failure | What happens | Provided by |
|---|---|---|
| An API pod crashes | Restarted; the other replica keeps serving | Deployment, liveness probe |
| A Pi running an API replica dies | Traffic shifts to the other replica; a replacement is scheduled on a surviving node | Service + readiness, anti-affinity |
| The Postgres **replica**'s node dies | Nothing user-visible; a new replica is rebuilt | CloudNativePG |
| The Postgres **primary**'s node dies | Replica promoted in seconds; `-rw` service repointed; API reconnects | CloudNativePG |
| Any one of the three Pis dies (incl. a control-plane node) | Cluster keeps scheduling and healing | K3s embedded etcd, 3 servers |
| A bad `DELETE` or a dropped table | Point-in-time restore to any second in 14 days | WAL archive + nightly backup |
| The whole site is lost | Rebuild from the offsite backup | Backblaze B2 / R2 copy |

What it does **not** survive: two Pis failing at once (etcd loses quorum —
reads still work, writes and scheduling stop until a node returns), and a
failure of the one network switch. Both are acceptable at this scale; the
switch is a $20 spare on a shelf.

## Hardware (the minimum that gives real HA)

Three Raspberry Pi 5 (the K3s servers, running workloads too) plus the x86
mini PC as an agent for heavy jobs. The build plan's shopping list already
has this; the only change from the earlier plan is **all three Pis are
servers**, not one server and two agents. Start with two Pis if you must, but
HA needs three: etcd requires an odd number and a majority.

## Install order

1. Flash Ubuntu Server 24.04 arm64 on each Pi; DHCP reservations. Harden each
   node BEFORE K3s: `hosts/10-hardening.conf` (SSH, keys only),
   `hosts/nftables-node.conf` plus `hosts/nftables-override.conf` (host
   firewall; the override stops `systemctl restart nftables` from flushing
   K3s's tables). Remote access is ONE Tailscale subnet router on the
   firewall, not Tailscale on every node — see the network guide, Part 6.
2. Put a DNS name (`k3s.lab.internal`) on your router that resolves to all
   three Pi addresses. This is the free "fixed registration address" that
   keeps `kubectl` and the agent working when the first Pi is the one down.
3. `deploy/cluster/install-k3s-ha.sh` on pi-1, then pi-2, pi-3, then hw1 as agent.
4. Platform via Helm, in this order: Longhorn → cert-manager → Sealed Secrets
   → Gitea → Argo CD → CloudNativePG operator → MinIO → kube-prometheus-stack
   → Keycloak → Velero. Then the GitOps flip: everything above goes into a
   `cluster-config` repo in Gitea and Argo CD owns the cluster from there.
   Network additions along the way: `k8s/lab-ca.yaml` right after
   cert-manager (private CA for *.lab.internal; every node also needs the
   root in /etc/rancher/k3s/registries.yaml to pull from git.lab.internal),
   and `k8s/network-policy.yaml` as soon as the `practiceops` namespace
   exists, before the Postgres cluster.
5. Seal the two Secrets in `k8s/postgres-cluster.yaml` and the one in
   `k8s/practiceops-api.yaml` (`kubeseal`), commit, and let Argo CD apply:
   Postgres cluster first, then the API (its PreSync Job migrates), then the
   console.
6. **Before any real data:** `kubectl delete pod practiceops-db-1` and watch
   the promotion; then restore last night's backup into a scratch cluster.
   A failover you have not watched and a backup you have not restored are
   both hypotheses.

## Keeping it free

- **No cloud load balancer.** Traefik (bundled) answers on the Pis directly;
  Tailscale is the only way in, so there is nothing to expose.
- **No managed database.** CloudNativePG gives you the managed-Postgres
  experience (failover, backups, PITR) on your own NVMe.
- **Offsite backups inside a free tier.** A practice-sized database with
  14-day retention is a few GB. Backblaze B2's first 10 GB and Cloudflare
  R2's 10 GB/month are both free as of this writing; check current terms.
  If you'd rather pay nothing ever, back up to on-cluster MinIO and rsync
  its bucket weekly to an external drive — just accept that it isn't offsite.
- **Power.** Three Pi 5s idle around 15 W total; the x86 box is the hungry
  one, so Postgres is pinned to the Pis and the box can sleep when no heavy
  job is running.
- **Nothing licensed.** Every component here is open source. The paid things
  (Longhorn Enterprise, Rancher Prime, RDS) exist, and you need none of them.

## Where cost would creep back in

Watch for these; each is a conscious decision, not an accident:
a public cloud VM "just for the console" (use the cluster), a managed
database "for safety" (restore-test instead), a second site for geographic
redundancy (a $70 UPS and an offsite backup cover the realistic risks), and
observability SaaS (kube-prometheus-stack is free and local).
