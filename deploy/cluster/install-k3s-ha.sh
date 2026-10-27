#!/usr/bin/env bash
# ============================================================================
# install-k3s-ha.sh — three-server K3s with embedded etcd (true failover)
# ============================================================================
# WHY THREE SERVERS, NOT ONE SERVER + TWO AGENTS:
#   With a single control plane, the apps and database survive a WORKER
#   dying, but if the control-plane node dies nothing can be rescheduled until
#   it comes back. Embedded etcd across three servers keeps the cluster
#   deciding and healing when any ONE node fails. etcd needs a majority, so
#   the count must be ODD — a fourth server raises the quorum without adding
#   tolerance. Workloads run on all three (no control-plane taint), which is
#   what makes this the minimum-hardware HA layout.
#
# COST: zero software cost. K3s, etcd, Traefik, Longhorn, CloudNativePG,
# Argo CD, Keycloak, MinIO, and Velero are all free and self-hosted. The only
# recurring costs in this whole design are electricity and (optionally) a
# few cents a month of offsite backup storage.
#
# USAGE (run on each node in order; pi-1 first):
#   NODE=pi-1 ./install-k3s-ha.sh             # initializes the cluster
#   NODE=pi-2 FIRST=<pi-1 ip> ./install-k3s-ha.sh
#   NODE=pi-3 FIRST=<pi-1 ip> ./install-k3s-ha.sh
#   NODE=hw1  FIRST=<pi-1 ip> ROLE=agent ./install-k3s-ha.sh   # x86 worker
# Read this whole file before running it; the token is the cluster's secret.
set -euo pipefail

: "${NODE:?set NODE=<hostname label>}"
: "${K3S_TOKEN:?set K3S_TOKEN to one long random string, the SAME on every node}"
ROLE="${ROLE:-server}"
# A fixed registration address (DNS name or a VIP) lets agents and kubectl
# keep working when pi-1 is the node that died. On a home network a DNS
# name that resolves to all three servers (round-robin) is the free option;
# kube-vip is the next step up if you want a true floating IP.
REG="${REG:-k3s.lab.internal}"

# Raspberry Pi prerequisite: K3s needs memory cgroups. Idempotent.
if [ -f /boot/firmware/cmdline.txt ] && ! grep -q cgroup_enable=memory /boot/firmware/cmdline.txt; then
  sudo sed -i 's/$/ cgroup_memory=1 cgroup_enable=memory/' /boot/firmware/cmdline.txt
  echo "cgroups enabled in cmdline.txt — REBOOT, then re-run this script"; exit 0
fi
sudo swapoff -a   # kubelets refuse swap; Longhorn and etcd want predictable memory

if [ "$ROLE" = "server" ] && [ -z "${FIRST:-}" ]; then
  # ---- First server: initialize the embedded etcd cluster -----------------
  curl -sfL https://get.k3s.io | K3S_TOKEN="$K3S_TOKEN" sh -s - server \
    --cluster-init \
    --tls-san="$REG" \
    --node-label "node=$NODE" \
    --write-kubeconfig-mode 644
  # ServiceLB stays ON. It is K3s's free, built-in "load balancer": for
  # Traefik's LoadBalancer Service it runs a small DaemonSet that binds 80/443
  # as hostPorts on every node, so https://<any node>/ reaches Traefik with no
  # cloud LB. Disabling it leaves Traefik's Service <pending> forever.
elif [ "$ROLE" = "server" ]; then
  # ---- Second/third server: join as an etcd peer ---------------------------
  curl -sfL https://get.k3s.io | K3S_TOKEN="$K3S_TOKEN" sh -s - server \
    --server "https://${FIRST}:6443" \
    --tls-san="$REG" \
    --node-label "node=$NODE"
else
  # ---- Agent (the x86 box): workloads only, no etcd ------------------------
  curl -sfL https://get.k3s.io | K3S_TOKEN="$K3S_TOKEN" sh -s - agent \
    --server "https://${FIRST}:6443" \
    --node-label "node=$NODE" --node-label "arch=amd64" --node-label "workload=heavy"
fi

echo "done. From any server: sudo k3s kubectl get nodes -o wide"
echo "Expect 'control-plane,etcd,master' roles on all three Pis."
