#!/usr/bin/env bash
set -euo pipefail

if [[ $(. /etc/os-release && echo "$VERSION_ID") != "24.04" ]]; then
  echo "This script is written for Ubuntu 24.04." >&2
  exit 1
fi

sudo apt-get update -q
sudo apt-get install -yq ca-certificates curl ufw unattended-upgrades rsync

sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" |
  sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update -q
sudo apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

sudo tee /etc/docker/daemon.json >/dev/null <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
JSON
sudo systemctl enable --now docker
sudo systemctl restart docker
sudo usermod -aG docker "$USER"

if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-faz3a.conf >/dev/null
sudo sysctl -q --system

sudo dpkg-reconfigure -f noninteractive unattended-upgrades

sudo ufw allow OpenSSH
sudo ufw --force enable

echo
echo "Done. Log out and back in once so your user can run docker, then run make deploy from your machine."
