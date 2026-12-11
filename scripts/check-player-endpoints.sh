#!/bin/bash
# Cek endpoint pemutar semua provider LayarDrama (dipakai cron tiap jam).
# Mencetak SATU BARIS per provider (PASS/FAIL + HTTP + waktu) + ringkasan,
# exit code 0 kalau semua lolos, 1 kalau ada yang gagal.
# Daftar drama uji: player-test-dramas.tsv (di folder yang sama).
# TIDAK pernah mencetak playUrl/key/kid.
set -e
cd "$(dirname "$0")"
exec python3 "$(dirname "$0")/check-player-endpoints.py"
