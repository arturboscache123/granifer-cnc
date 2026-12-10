#!/bin/sh
# Publica o site na Netlify (granifercnc.netlify.app)
set -e
cd "$(dirname "$0")"
Z=$(mktemp -d)/deploy.zip
date +%s > version.txt
zip -qr "$Z" index.html styles.css app.js db.js seed.js config.js _headers version.txt manifest.webmanifest icon-192.png icon-512.png apple-touch-icon.png
curl -s -X POST "https://api.netlify.com/api/v1/sites/$(cat .netlify-site)/deploys" -H "Content-Type: application/zip" --data-binary @"$Z"
