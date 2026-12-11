#!/bin/sh
# Publica o site no GitHub Pages (arturboscache123.github.io/granifer-cnc) — grátis, sem limite.
set -e
cd "$(dirname "$0")"
date +%s > version.txt
git add -A
git commit -qm "Publicação $(date '+%d/%m/%Y %H:%M')" || true
git -c push.negotiate=true push origin main
