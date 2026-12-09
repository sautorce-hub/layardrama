#!/bin/bash
# Deploy LayarDrama + panaskan cache (wajib setelah restart, supaya hit pertama Googlebot tidak kena cache dingin)
set -e
cd /var/www/layardrama
echo '== git pull =='
git pull origin main
echo '== npm install =='
npm install
echo '== build =='
npm run build
echo '== restart PM2 =='
pm2 delete layardrama || true
NODE_ENV=production pm2 start ./node_modules/.bin/tsx --name layardrama -- server.ts
pm2 save
echo '== tunggu server naik (10 detik) =='
sleep 10
echo '== PEMANASAN CACHE (jangan dilewati) =='
curl -s -o /dev/null -w 'homepage warmup TTFB %{time_starttransfer}s code %{http_code}\n' https://layar-drama.xyz/
curl -s -o /dev/null -w 'sitemap warmup TTFB %{time_starttransfer}s code %{http_code}\n' https://layar-drama.xyz/sitemap.xml
curl -s -o /dev/null -w 'robots warmup TTFB %{time_starttransfer}s code %{http_code}\n' https://layar-drama.xyz/robots.txt
curl -s -o /dev/null -w 'dramas-1 warmup TTFB %{time_starttransfer}s code %{http_code}\n' https://layar-drama.xyz/sitemaps/dramas-1.xml
echo '== VERIFIKASI LIVE =='
curl -s https://layar-drama.xyz/ | grep -o '<title>[^<]*</title>'
curl -s -o /dev/null -w 'favicon.svg %{http_code}\n' https://layar-drama.xyz/favicon.svg
curl -s -o /dev/null -w 'favicon.ico %{http_code}\n' https://layar-drama.xyz/favicon.ico
curl -s -o /dev/null -w 'sitemap.xml %{http_code}\n' https://layar-drama.xyz/sitemap.xml
pm2 status
echo 'DEPLOY SELESAI'
