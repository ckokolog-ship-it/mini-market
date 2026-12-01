#!/bin/bash
# funnel.sh -- on forms1, as chris: the page of the customers of the deliveries on the internet with https, by
# Tailscale Funnel (no port of the FRITZ!Box opened; its certificate by Tailscale): https://<name>.<tailnet>.ts.net
# -> the door of k3s (track-gw.yaml: only /track/ and its files, nothing else of the mini market). docs/ODIGIES_DIANOMES.md.
#
#   bash funnel.sh               Tailscale installed (once), this computer in your tailnet as "track" (a link to log in,
#                                the first time), the funnel on; the address to put in «Διανομές» → Ρυθμίσεις
#   bash funnel.sh --status      what is on the internet now
#   bash funnel.sh --off         the funnel off (the page of the customers: in the house only)
#
# Once in the admin console of Tailscale: DNS → HTTPS Certificates on; and Funnel allowed for this machine (the
# command shows a link to it when it is not).
set -euo pipefail
NAME=${TRACK_NAME:-track}
TARGET=${TRACK_TARGET:-http://192.168.178.211:8500}
die() { echo "== $*" >&2; exit 1; }
[ "$(id -u)" != 0 ] || die "as chris, not as root (sudo is asked when needed)"
case ${1:-} in
  --status) sudo tailscale funnel status; exit 0 ;;
  --off) sudo tailscale funnel --bg off 2>/dev/null || sudo tailscale funnel reset; echo "== the funnel off"; exit 0 ;;
  '') ;;
  *) die "unknown: $1 (--status, --off)" ;;
esac
code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$TARGET/track/" || true)
[ "$code" = 200 ] || die "the door of k3s does not answer: $TARGET/track/ ($code). First: lab_update mm (track-gw.yaml)"
if ! command -v tailscale >/dev/null; then
  echo "== Tailscale: installed (its own repository of packages)"
  curl -fsSL https://tailscale.com/install.sh | sudo sh
fi
sudo systemctl enable --now tailscaled
if ! sudo tailscale status >/dev/null 2>&1; then
  echo "== into your tailnet as \"$NAME\": open the link below and log in"
  sudo tailscale up --hostname="$NAME"
fi
echo "== the funnel: $TARGET on the internet"
sudo tailscale funnel --bg "$TARGET"
DNS=$(sudo tailscale status --json | sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -1)
echo "== the address for the customers: https://$DNS"
echo "   («Διανομές» → Ρυθμίσεις διαδρομών → Δημόσια διεύθυνση για τους πελάτες)"
code=$(curl -s -o /dev/null -m 15 -w '%{http_code}' "https://$DNS/track/" || true)
echo "== https://$DNS/track/: $code (200: ready; else a minute more, the certificate the first time)"
