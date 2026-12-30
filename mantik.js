// Qullamaggie kuralları. Eşikleri arayüzden de değiştirebilirsiniz.
const VARSAYILAN = {
  minCiro: 50,      // 20 günlük ort. işlem tutarı, milyon TL
  minAdr: 3,        // %
  dilim: 5,         // momentumda en güçlü %X
  minYukselis: 30,  // taban öncesi hareket, %
  minTaban: 10,     // gün
  maxTaban: 40,     // gün
  maxDerinlik: 25,  // %
  yakinlik: 5,      // "hazır" için kırılıma uzaklık, %
  minBosluk: 5,     // EP açılış boşluğu, % (BIST günlük limiti %10)
  epHacim: 3,       // EP hacim katı
  parabolik: 40,    // 10 günde yükseliş, %
};

const ort = a => a.reduce((x, y) => x + y, 0) / a.length;
const enb = a => Math.max(...a), enk = a => Math.min(...a);
const sma = (b, n, son = b.length) => son >= n ? ort(b.slice(son - n, son).map(x => x[4])) : NaN;
const getiri = (b, n) => b.length > n ? (b.at(-1)[4] / b.at(-1 - n)[4] - 1) * 100 : NaN;

function olcum(h) {
  const b = h.b, n = b.length, s = b[n - 1], once = b.slice(Math.max(0, n - 21), n - 1);
  const m = {
    k: h.k, ad: h.ad, sektor: h.s, b, fiyat: s[4], tarih: s[0],
    degisim: getiri(b, 1), a1: getiri(b, 21), a3: getiri(b, 63), a6: getiri(b, 126),
    adr: ort(b.slice(-20).map(x => (x[2] / x[3] - 1) * 100)),
    ciro: ort(b.slice(-20).map(x => x[4] * x[5])) / 1e6,
    hacimKati: s[5] / ort(once.map(x => x[5])),
    s10: sma(b, 10), s20: sma(b, 20), s50: sma(b, 50),
  };
  // Günlük limit %10 iken daha büyük kapanış farkı: büyük olasılıkla düzeltilmemiş bedelli/bedelsiz
  m.suphe = b.slice(-130).some((x, i, a) => i && Math.abs(x[4] / a[i - 1][4] - 1) > 0.11);
  return m;
}

// Momentum: her dönem için yüzdelik sıra (1 = en güçlü %1)
function sirala(liste) {
  for (const d of ['a1', 'a3', 'a6']) {
    const gecerli = liste.filter(m => Number.isFinite(m[d])).sort((x, y) => y[d] - x[d]);
    gecerli.forEach((m, i) => m[d + 'Dilim'] = Math.max(1, Math.ceil((i + 1) / gecerli.length * 100)));
  }
  liste.forEach(m => m.enIyiDilim = Math.min(m.a1Dilim ?? 100, m.a3Dilim ?? 100, m.a6Dilim ?? 100));
}

function kirilim(m, p) {
  const b = m.b, n = b.length;
  if (n < 70) return null;
  const bas45 = n - 1 - 45;                       // bugün hariç son 45 gün
  const pencere = b.slice(bas45, n - 1);
  const tepe = enb(pencere.map(x => x[2]));
  const tabanBas = bas45 + pencere.findIndex(x => x[2] >= tepe * 0.97);
  const sure = n - 1 - tabanBas;
  if (sure < p.minTaban || sure > p.maxTaban) return null;

  const dip = enk(b.slice(Math.max(0, tabanBas - 63), tabanBas + 1).map(x => x[3]));
  const yukselis = (tepe / dip - 1) * 100;
  const taban = b.slice(tabanBas, n - 1);
  const derinlik = (1 - enk(taban.map(x => x[3])) / tepe) * 100;
  const genislik = d => (enb(d.map(x => x[2])) - enk(d.map(x => x[3]))) / tepe;
  const daralma = genislik(taban.slice(-5)) / genislik(taban.slice(0, 5));
  const yari = Math.floor(taban.length / 2);
  const yukselenDip = enk(taban.slice(yari).map(x => x[3])) >= enk(taban.slice(0, yari).map(x => x[3]));
  const maUstu = m.fiyat >= m.s20 * 0.98 || (m.fiyat >= m.s50 && m.fiyat <= m.s20 * 1.02);
  const maYukari = m.s20 > sma(b, 20, n - 5) && m.s50 > sma(b, 50, n - 5);

  if (yukselis < p.minYukselis || derinlik > p.maxDerinlik || daralma > 0.75 ||
      !yukselenDip || !maUstu || !maYukari) return null;

  const s = b[n - 1];
  const uzaklik = (tepe / m.fiyat - 1) * 100;
  const sonuc = { pivot: tepe, sure, yukselis, derinlik, daralma, uzaklik };
  if (s[4] > tepe) {
    sonuc.durum = 'KIRILIM';
    sonuc.giris = Math.max(tepe, s[1]);
    sonuc.stop = s[3];
    sonuc.risk = (1 - sonuc.stop / sonuc.giris) * 100;
    sonuc.stopUygun = sonuc.risk <= m.adr;
  } else {
    sonuc.durum = uzaklik <= p.yakinlik ? 'HAZIR' : 'TABANDA';
  }
  return sonuc;
}

// Episodic Pivot: son 5 günde boşluk + hacim + piyasanın olumlu tepkisi
function episodik(m, p) {
  const b = m.b, n = b.length;
  for (let i = n - 1; i >= Math.max(21, n - 5); i--) {
    const [t, o, h, l, c, v] = b[i];
    const bosluk = (o / b[i - 1][4] - 1) * 100;
    const kat = v / ort(b.slice(i - 20, i).map(x => x[5]));
    const konum = h > l ? (c - l) / (h - l) : 1;
    if (bosluk >= p.minBosluk && kat >= p.epHacim && konum >= 0.5 && c >= o * 0.99 && m.fiyat >= l) {
      const risk = (1 - l / c) * 100;
      return { tarih: t, bosluk, kat, stop: l, giris: c, risk, stopUygun: risk <= m.adr, gunOnce: n - 1 - i };
    }
  }
  return null;
}

function parabolik(m, p) {
  const b = m.b, n = b.length;
  if (n < 30) return null;
  const y10 = (enb(b.slice(-5).map(x => x[4])) / enk(b.slice(-12).map(x => x[3])) - 1) * 100;
  const uzama = (enb(b.slice(-3).map(x => x[2])) / m.s20 - 1) * 100;
  if (y10 < p.parabolik || uzama < 25) return null;
  const s = b[n - 1], o = b[n - 2];
  const zayif = s[4] < o[3] ? 'Önceki günün dibi kırıldı'
              : (s[4] < s[1] && s[4] < o[4]) ? 'Kırmızı mum, düşük kapanış' : null;
  return { y10, uzama, zayif };
}

function tara(hisseler, p = VARSAYILAN, supheliDahil = false) {
  const tum = hisseler.map(olcum);
  const liste = tum.filter(m => m.ciro >= p.minCiro && (supheliDahil || !m.suphe));
  sirala(liste);
  for (const m of liste) {
    m.lider = m.enIyiDilim <= p.dilim;
    const yeterliAdr = m.adr >= p.minAdr;
    m.kirilim = yeterliAdr ? kirilim(m, p) : null;
    m.ep = episodik(m, p);
    m.parabol = parabolik(m, p);
  }
  // Sektör gücü: 1 aylık getirinin medyanı
  const gruplar = {};
  liste.filter(m => Number.isFinite(m.a1)).forEach(m => (gruplar[m.sektor] ||= []).push(m.a1));
  const sektorler = Object.entries(gruplar).map(([ad, v]) => {
    v.sort((a, b) => a - b);
    return { ad, adet: v.length, medyan: (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 };
  }).sort((a, b) => b.medyan - a.medyan);
  return { liste, tum, sektorler };
}

// Pozisyon büyüklüğü: risk bütçesi ve portföy tavanı birlikte
function pozisyon(sermaye, riskYuzde, giris, stop, tavanYuzde = 20) {
  if (!(sermaye > 0 && riskYuzde > 0 && giris > stop && stop > 0)) return null;
  const adet = Math.floor(Math.min(sermaye * riskYuzde / 100 / (giris - stop),
                                   sermaye * tavanYuzde / 100 / giris));
  return { adet, tutar: adet * giris, zarar: adet * (giris - stop) };
}

if (typeof module !== 'undefined') module.exports = { VARSAYILAN, tara, olcum, pozisyon, sma };
