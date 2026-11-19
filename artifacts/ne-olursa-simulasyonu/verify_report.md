# Verify Report — ne-olursa-simulasyonu
_Reference: atdd.md / code_diff.md yok (görev pipeline dışı, doğrudan istekle yapıldı)_

## Verification Gates
| # | Gate | Result | Evidence / Reason |
|---|------|--------|--------------------|
| 1 | Dosya konumu | PASS | `git status`: main.py, scenario.py, test_what_if.py, WhatIfCard.tsx, Button.tsx, api.ts, types.ts, CustomerDetail.tsx, ChurnPrediction.tsx mevcut |
| 2 | Build/derleme | PASS | `npm run build` (tsc --noEmit && vite build) ✓ built in 7.26s. HEAD'de 11 lucide ikon tip hatası vardı; `Button.icon` tipi `LucideIcon` yapılarak hepsi giderildi |
| 3 | Supabase | N/A | Supabase çağıran kod / migration yok |
| 4 | Lint | N/A | Projede linter/formatter yapılandırması yok (ruff/eslint/prettier config yok) |
| 5 | Type check | PASS | `tsc --noEmit` 0 hata (build içinde) |
| 6 | Unit testler | PASS | `pytest backend/tests` → 140 passed (6 yeni: test_what_if.py) |
| 7 | E2E testler | PASS (manuel) | E2E suite yok; Browser pane ile /musteri-riski/5178-LMXOP: "2 yıl" seçildi → %93,4 → %49,6 (−43,7 puan), console hatası yok |
| 8 | Lighthouse | N/A | Lighthouse MCP bu oturumda yok |
| 9 | Erişilebilirlik | N/A | Gate 8'e bağlı; kart radiogroup/aria-live/label kullanıyor |
| 10 | Güvenlik taraması | INCONCLUSIVE | security-scan runner (~/.claude/security-tools/venv) makinede yok |
| 11 | AI code review | PENDING (red-team) | |
| 12 | Görsel regresyon | N/A | vision-test çalıştırılmadı; ekran görüntüsüyle manuel kontrol yapıldı |
| 13 | DAST (ZAP) | N/A | threat-model AC-S yok |
| 14 | İnsan onayı | PENDING | |

## AC -> Test Mapping
1. Detay yanıtı senaryo başlangıç değerlerini içerir -> test_detail_includes_scenario_matching_raw_row -> PASS
2. Değişmemiş senaryo kayıtlı olasılığı üretir -> test_unchanged_scenario_reproduces_stored_probability -> PASS
3. 2 yıllık sözleşme riski düşürür, delta tutarlı -> test_two_year_contract_lowers_risk -> PASS
4. Bilinmeyen müşteri 404 -> test_unknown_customer_404 -> PASS
5. Geçersiz gövde 422 -> test_invalid_body_422 -> PASS
6. OpenML profilinde 409 -> test_openml_409 -> PASS

## Coverage / Quality Notes
Refactor adayı yok (diff zaten minimal/CAVEMAN'a uygun).

## ECC Danışman Bulguları
Koşul yok, çağrılmadı.
