#!/usr/bin/env python3
"""BIST günlük fiyat verisini indirir ve data.json üretir.

Kullanım:
    python tarama.py          # gerçek veri (internet gerekir)
    python tarama.py --demo   # uydurma örnek veri (arayüzü denemek için)
"""
import json
import math
import random
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

KLASOR = Path(__file__).resolve().parent
CUBUK_SAYISI = 200                      # hisse başına saklanan gün
IST = timezone(timedelta(hours=3))


def sembol_listesi():
    """TradingView tarayıcısından BIST hisse listesi; olmazsa semboller.txt."""
    import requests

    govde = {
        "columns": ["name", "description", "sector"],
        "filter": [{"left": "type", "operation": "equal", "right": "stock"}],
        "markets": ["turkey"],
        "range": [0, 1500],
    }
    try:
        r = requests.post("https://scanner.tradingview.com/turkey/scan", json=govde,
                          headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
        r.raise_for_status()
        liste = {}
        for satir in r.json()["data"]:
            kod, ad, sektor = satir["d"]
            if satir["s"].startswith("BIST:"):
                liste[kod] = (ad or kod, sektor or "Diğer")
        if len(liste) < 100:
            raise ValueError(f"beklenenden az sembol: {len(liste)}")
        return liste, "tam"
    except Exception as hata:
        print(f"UYARI: TradingView listesi alınamadı ({hata}); semboller.txt kullanılıyor")
        kodlar = []
        for satir in (KLASOR / "semboller.txt").read_text(encoding="utf-8").splitlines():
            satir = satir.split("#")[0]
            kodlar += satir.upper().split()
        return {k: (k, "Diğer") for k in kodlar}, "yedek"


def gercek_veri():
    import yfinance as yf

    liste, kaynak = sembol_listesi()
    kodlar = sorted(liste)
    baslangic = date.today() - timedelta(days=330)
    hisseler = []
    for i in range(0, len(kodlar), 80):
        grup = kodlar[i:i + 80]
        tablo = yf.download([f"{k}.IS" for k in grup], start=baslangic, interval="1d",
                            group_by="ticker", auto_adjust=True, progress=False,
                            threads=True)
        for k in grup:
            try:
                df = tablo[f"{k}.IS"].dropna(subset=["Open", "High", "Low", "Close"])
            except KeyError:
                continue
            if len(df) < 30:
                continue
            cubuklar = [
                [t.strftime("%Y-%m-%d"), round(float(s.Open), 4), round(float(s.High), 4),
                 round(float(s.Low), 4), round(float(s.Close), 4),
                 0 if math.isnan(s.Volume) else int(s.Volume)]
                for t, s in df.tail(CUBUK_SAYISI).iterrows()
            ]
            hisseler.append({"k": k, "ad": liste[k][0], "s": liste[k][1], "b": cubuklar})
        print(f"{min(i + 80, len(kodlar))}/{len(kodlar)} işlendi")

    # Verinin büyük kısmı gelmediyse eski sayfa bozulmasın diye hata ver
    if len(hisseler) < 0.6 * len(kodlar):
        raise SystemExit(f"HATA: {len(kodlar)} sembolden yalnızca {len(hisseler)} tanesi indi.")

    # Güncel olmayan (işleme kapalı vb.) hisseleri at
    son = max(h["b"][-1][0] for h in hisseler)
    sinir = (date.fromisoformat(son) - timedelta(days=7)).isoformat()
    return [h for h in hisseler if h["b"][-1][0] >= sinir], kaynak


# ---------------------------------------------------------------- demo veri
def _gunler(n):
    g, d = [], date.today()
    while len(g) < n:
        if d.weekday() < 5:
            g.append(d.isoformat())
        d -= timedelta(days=1)
    return g[::-1]


def _seri(getiriler, bas=20.0, hacim=8e6, aralik=None):
    gunler, c, out = _gunler(len(getiriler)), bas, []
    for i, (g, t) in enumerate(zip(getiriler, gunler)):
        o = c * (1 + random.uniform(-.004, .004))
        c = c * (1 + g)
        a = aralik[i] if aralik else .02
        out.append([t, round(o, 2), round(max(o, c) * (1 + a / 2), 2),
                    round(min(o, c) * (1 - a / 2), 2), round(c, 2),
                    int(hacim * random.uniform(.8, 1.2))])
    return out


def demo_veri():
    random.seed(7)
    rast = lambda n, m=0.0, s=.018: [max(-.09, min(.09, random.gauss(m, s))) for _ in range(n)]
    hisseler = [{"k": f"RASTGELE{i:02d}", "ad": "Demo hisse", "s": random.choice(["Sanayi", "Finans", "Enerji"]),
                 "b": _seri(rast(200))} for i in range(40)]

    # Kırılım: güçlü yükseliş + daralan taban
    g = rast(150, 0, .008) + [.035] * 20
    a = [.03] * 170
    taban = [-.05, -.02, .01, .02, -.03, .01, .015, -.02, .012, .008,
             -.012, .006, .007, -.006, .005, .004, -.003, .003, .012, .014]
    g += taban
    a += [.05 - .0022 * i for i in range(20)]
    hisseler.append({"k": "DEMOKIRILIM", "ad": "Demo: daralan taban", "s": "Teknoloji",
                     "b": _seri(g, aralik=a, hacim=2e7)})

    # EP: boşlukla açılış + yüksek hacim
    b = _seri(rast(200, 0, .007), hacim=1e7)
    onceki = b[-2][4]
    b[-1] = [b[-1][0], round(onceki * 1.07, 2), round(onceki * 1.099, 2),
             round(onceki * 1.06, 2), round(onceki * 1.095, 2), 60_000_000]
    hisseler.append({"k": "DEMOEP", "ad": "Demo: bilanço sıçraması", "s": "Sanayi", "b": b})

    # Parabolik: üst üste tavan, son gün zayıflama
    b = _seri(rast(192, 0, .006) + [.095] * 7 + [-.05], hacim=2e7)
    hisseler.append({"k": "DEMOPARABOL", "ad": "Demo: aşırı uzama", "s": "Enerji", "b": b})
    return hisseler, "demo"


def main():
    demo = "--demo" in sys.argv
    hisseler, kaynak = demo_veri() if demo else gercek_veri()
    veri = {"guncelleme": datetime.now(IST).strftime("%d.%m.%Y %H:%M"),
            "kaynak": kaynak, "hisseler": hisseler}
    (KLASOR / "data.json").write_text(
        json.dumps(veri, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"data.json yazıldı: {len(hisseler)} hisse ({kaynak})")


if __name__ == "__main__":
    main()
