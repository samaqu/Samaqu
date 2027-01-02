/**
 * Pemandangan flat di banner menu panel, segaya dengan gambar Beranda tapi beda isi tiap menu.
 * Hiasan (`aria-hidden`); warnanya ikut tema lewat kelas di `tema-panel.css`. Ukuran kanvas = gambar Beranda.
 */
function Awan({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return <path className="w-awan" transform={`translate(${x} ${y}) scale(${s})`} d="M8 36h64a8 8 0 0 0 0-16h-7a15 15 0 0 0-28-6 11 11 0 0 0-20 6H8a8 8 0 0 0 0 16z" />;
}

function Cemara({ x, y, t }: { x: number; y: number; t: number }) {
  return <path className="w-gelap" d={`M${x} ${y}c${-t / 4.5} ${-t / 4} ${-t / 4.5} ${-t * 0.6} 0 ${-t}c${t / 4.5} ${t * 0.4} ${t / 4.5} ${t * 0.75} 0 ${t}z`} />;
}

/** Gedung dengan sisi teduh dan jendela berjajar. */
function Gedung({ x, y, l, warna = "w-putih", jendela = "w-sedang" }: { x: number; y: number; l: number; warna?: string; jendela?: string }) {
  const baris = Math.floor((214 - y) / 24);
  return (
    <>
      <rect className={warna} x={x} y={y} width={l} height={240 - y} />
      <rect className="w-teduh" x={x + l - 8} y={y} width="8" height={240 - y} />
      {Array.from({ length: baris }, (_, i) => (
        <g key={i} className={jendela}>
          <rect x={x + 7} y={y + 13 + i * 24} width="8" height="12" rx="1" />
          <rect x={x + 21} y={y + 13 + i * 24} width="8" height="12" rx="1" />
        </g>
      ))}
    </>
  );
}

/** AI Performance: kota chat. Ponsel sebagai menara, balon chat sebagai awan, gedung sebagai grafik penjualan. */
function KotaChat() {
  return (
    <>
      <circle className="w-surya" cx="436" cy="92" r="44" />
      <Awan x={596} y={2} s={0.8} />
      <path className="w-tanah" d="M96 240c44-30 104-42 176-42h448v42z" />
      <path className="w-garis" d="M190 226h36M250 214h22M300 230h42" />
      {/* balon chat */}
      <path className="w-putih" d="M286 34h84a12 12 0 0 1 12 12v24a12 12 0 0 1-12 12h-58l-16 14V82h-10a12 12 0 0 1-12-12V46a12 12 0 0 1 12-12z" />
      <g className="w-sedang"><circle cx="308" cy="58" r="5" /><circle cx="328" cy="58" r="5" /><circle cx="348" cy="58" r="5" /></g>
      {/* pesawat kertas */}
      <path className="w-jejak" d="M160 150c22 14 44 6 54-14" />
      <path className="w-putih" d="m216 130 52-26-22 46-10-12z" /><path className="w-teduh" d="m268 104-32 34 1 16 9-7z" />
      {/* gedung grafik */}
      <Gedung x={566} y={158} l={42} />
      <Gedung x={614} y={118} l={42} warna="w-aksen" jendela="w-putih" />
      <Gedung x={662} y={74} l={58} />
      <rect className="w-sedang" x="656" y="68" width="64" height="7" />
      <Cemara x={452} y={208} t={50} /><Cemara x={436} y={210} t={34} />
      {/* ponsel */}
      <rect className="w-gelap" x="468" y="40" width="92" height="178" rx="16" />
      <rect className="w-putih" x="475" y="48" width="78" height="162" rx="10" />
      <path className="w-sedang" d="M485 48h58a10 10 0 0 1 10 10v16h-78V58a10 10 0 0 1 10-10z" />
      <circle className="w-putih" cx="488" cy="61" r="6" /><rect className="w-putih" x="499" y="58" width="32" height="6" rx="3" />
      <rect className="w-teduh" x="482" y="84" width="46" height="18" rx="7" />
      <rect className="w-aksen" x="502" y="108" width="44" height="18" rx="7" />
      <rect className="w-teduh" x="482" y="132" width="50" height="38" rx="7" />
      <path className="w-sedang" d="M501 137h12l9 6-4 8-3-2v17h-16v-17l-3 2-4-8z" />
      <rect className="w-aksen" x="502" y="176" width="44" height="18" rx="7" /><path className="w-centang" d="m517 185 5 5 9-9" />
      {/* paket */}
      <rect className="w-putih" x="374" y="194" width="46" height="34" /><rect className="w-teduh" x="412" y="194" width="8" height="34" /><path className="w-aksen" d="M391 194h10v15l-5-4-5 4z" />
      <rect className="w-aksen" x="384" y="172" width="28" height="22" /><rect className="w-putih" x="395" y="172" width="6" height="22" />
    </>
  );
}

/** Pelanggan: jalan pertokoan. Toko Samaqu, rumah pelanggan dengan penanda lokasi, dan mobil pengantar. */
function JalanToko() {
  const pin = (x: number, y: number) => (
    <g transform={`translate(${x} ${y})`}><path className="w-aksen" d="M0 0c-10-13-15-19-15-27a15 15 0 0 1 30 0c0 8-5 14-15 27z" /><circle className="w-putih" cx="0" cy="-27" r="6" /></g>
  );
  return (
    <>
      <circle className="w-surya" cx="322" cy="84" r="40" />
      <Awan x={336} y={84} s={0.75} /><Awan x={196} y={34} s={0.85} /><Awan x={630} y={0} s={0.7} />
      <path className="w-burung" d="M402 38q6-7 11 0q5-7 11 0M434 24q5-6 9 0q4-6 9 0" />
      <path className="w-tanah" d="M80 240c44-24 104-34 176-34h464v34z" />
      <path className="w-garis" d="M176 230h34M330 230h34M400 230h34" />
      {/* rumah kiri */}
      <rect className="w-putih" x="372" y="154" width="70" height="66" /><rect className="w-teduh" x="433" y="154" width="9" height="66" />
      <path className="w-sedang" d="m362 156 45-36 45 36z" /><path className="w-aksen" d="M382 220v-28a9 9 0 0 1 18 0v28z" /><rect className="w-sedang" x="410" y="174" width="14" height="14" rx="1" />
      {pin(407, 116)}
      <Cemara x={356} y={220} t={52} /><Cemara x={342} y={221} t={34} />
      {/* rumah kanan */}
      <rect className="w-putih" x="662" y="128" width="58" height="92" /><path className="w-sedang" d="m650 130 44-36 26 21v15z" />
      <path className="w-sedang" d="M676 166v-14a7 7 0 0 1 14 0v14zM698 166v-14a7 7 0 0 1 14 0v14z" /><path className="w-aksen" d="M686 220v-30a9 9 0 0 1 18 0v30z" />
      {pin(692, 88)}
      {/* toko */}
      <rect className="w-putih" x="474" y="92" width="172" height="130" /><rect className="w-teduh" x="634" y="92" width="12" height="130" />
      <rect className="w-gelap" x="466" y="68" width="188" height="30" rx="4" /><text className="w-nama" x="560" y="89" textAnchor="middle">SAMAQU</text>
      {Array.from({ length: 8 }, (_, i) => (
        <path key={i} className={i % 2 ? "w-putih" : "w-aksen"} d={`M${468 + i * 23} 98h23v22a11.5 11.5 0 0 1-23 0z`} />
      ))}
      <path className="w-bayang" d="M474 136h160v5H474z" />
      <rect className="w-sedang" x="486" y="146" width="78" height="60" rx="2" /><rect className="w-teduh" x="480" y="206" width="90" height="7" />
      <path className="w-putih" d="M518 153h14l13 9-5 11-5-3v33h-20v-33l-5 3-5-11z" /><path className="w-lipat" d="M525 155v18" />
      <path className="w-gelap" d="M586 222v-58a18 18 0 0 1 36 0v58z" /><path className="w-sedang" d="M592 192v-28a12 12 0 0 1 24 0v28z" /><circle className="w-putih" cx="616" cy="202" r="2.4" />
      {/* mobil pengantar */}
      <path className="w-putih" d="M214 164h66v52h-66z" /><path className="w-aksen" d="M214 184h66v10h-66z" />
      <path className="w-sedang" d="M280 178h24l16 18v20h-40z" /><path className="w-putih" d="M287 184h14l10 12h-24z" />
      <circle className="w-gelap" cx="236" cy="217" r="10" /><circle className="w-gelap" cx="300" cy="217" r="10" /><circle className="w-putih" cx="236" cy="217" r="4" /><circle className="w-putih" cx="300" cy="217" r="4" />
    </>
  );
}

/** Performa Admin: stasiun dengan menara jam dan kereta yang tiba tepat waktu. */
function Stasiun() {
  return (
    <>
      <circle className="w-surya" cx="398" cy="88" r="42" />
      <Awan x={250} y={40} s={0.85} /><Awan x={406} y={92} s={0.75} /><Awan x={632} y={24} s={0.8} />
      <path className="w-burung" d="M446 34q6-7 11 0q5-7 11 0M476 20q5-6 9 0q4-6 9 0" />
      <path className="w-tanah" d="M70 240c44-22 104-30 176-30h474v30z" />
      <Cemara x={436} y={212} t={56} /><Cemara x={420} y={213} t={36} /><Cemara x={706} y={212} t={62} />
      {/* sayap stasiun */}
      <rect className="w-putih" x="456" y="130" width="236" height="82" /><rect className="w-teduh" x="680" y="130" width="12" height="82" />
      <path className="w-sedang" d="M446 132l14-24h228l14 24z" />
      {[470, 498, 616, 644].map((x) => <path key={x} className="w-sedang" d={`M${x} 200v-34a9 9 0 0 1 18 0v34z`} />)}
      {[448, 470, 492, 514, 604, 627, 650, 673].map((x, i) => <path key={x} className={i % 2 ? "w-putih" : "w-aksen"} d={`M${x} 132h22v10a11 11 0 0 1-22 0z`} />)}
      {/* menara jam */}
      <rect className="w-putih" x="536" y="54" width="68" height="158" /><rect className="w-teduh" x="594" y="54" width="10" height="158" />
      <path className="w-aksen" d="M526 56l44-38 44 38z" /><rect className="w-gelap" x="568.5" y="6" width="3" height="16" />
      <circle className="w-gelap" cx="567" cy="86" r="22" /><circle className="w-putih" cx="567" cy="86" r="17" /><path className="w-jarum" d="M567 75v11l8 5" />
      <rect className="w-teduh" x="532" y="118" width="76" height="6" />
      <path className="w-gelap" d="M550 212v-46a17 17 0 0 1 34 0v46z" /><path className="w-sedang" d="M556 212v-45a11 11 0 0 1 22 0v45z" />
      {/* rel + kereta */}
      <path className="w-garis" d="M112 230h608" />
      <path className="w-aksen" d="M206 158h186v60H172v-20c0-26 12-40 34-40z" /><path className="w-putih" d="M172 196h220v8H172z" />
      <path className="w-putih" d="M206 168h16v20h-38c2-14 10-20 22-20z" />
      {[234, 270, 306, 342].map((x) => <rect key={x} className="w-putih" x={x} y="168" width="26" height="20" rx="3" />)}
      <rect className="w-gelap" x="376" y="168" width="10" height="44" rx="2" />
      {[200, 226, 336, 362].map((x) => <circle key={x} className="w-gelap" cx={x} cy="220" r="8" />)}
    </>
  );
}

/** Reseller: pelabuhan. Kapal membawa kiriman dari gudang Samaqu ke toko-toko reseller. */
function Pelabuhan() {
  const peti = ["w-aksen", "w-putih", "w-sedang", "w-aksen", "w-putih"];
  return (
    <>
      <circle className="w-surya" cx="318" cy="86" r="42" />
      <Awan x={196} y={56} s={0.8} /><Awan x={372} y={8} s={0.75} /><Awan x={626} y={4} s={0.8} />
      <path className="w-burung" d="M232 32q6-7 11 0q5-7 11 0M266 20q5-6 9 0q4-6 9 0" />
      <path className="w-tanah" d="M70 240c44-22 104-32 176-32h474v32z" />
      {/* gudang */}
      <rect className="w-putih" x="588" y="128" width="132" height="84" /><rect className="w-teduh" x="588" y="128" width="132" height="8" />
      <path className="w-sedang" d="M578 130l76-40 66 34v6z" />
      <rect className="w-gelap" x="610" y="112" width="92" height="24" rx="3" /><text className="w-nama" x="656" y="130" textAnchor="middle">SAMAQU</text>
      <rect className="w-sedang" x="602" y="152" width="46" height="60" /><path className="w-lipat" d="M602 212h46" />
      <path className="w-teduh" d="M602 164h46v4h-46zM602 178h46v4h-46zM602 192h46v4h-46z" />
      <rect className="w-aksen" x="664" y="188" width="26" height="24" /><rect className="w-putih" x="674" y="188" width="6" height="24" />
      <rect className="w-sedang" x="692" y="194" width="20" height="18" />
      {/* derek */}
      <path className="w-aksen" d="M494 66h9v146h-9zM556 66h9v146h-9zM398 54h180v12H398zM494 132h70v7h-70z" />
      <rect className="w-gelap" x="516" y="38" width="30" height="18" rx="3" />
      <path className="w-garis" d="M446 66v24M478 66v24" /><rect className="w-putih" x="438" y="88" width="48" height="26" /><path className="w-teduh" d="M448 88h4v26h-4zM460 88h4v26h-4zM472 88h4v26h-4z" />
      {/* kapal */}
      {peti.map((warna, i) => <rect key={`a${i}`} className={warna} x={218 + i * 34} y="150" width="32" height="22" />)}
      {[...peti].reverse().slice(0, 4).map((warna, i) => <rect key={`b${i}`} className={warna} x={218 + i * 34} y="126" width="32" height="22" />)}
      <rect className="w-aksen" x="408" y="106" width="16" height="22" /><rect className="w-putih" x="394" y="124" width="46" height="50" />
      {[400, 413, 426].map((x) => <rect key={x} className="w-sedang" x={x} y="132" width="8" height="10" rx="1" />)}
      <path className="w-gelap" d="M196 172h266l-24 44H222z" /><path className="w-aksen" d="M206.9 192h244.2l-4.4 8H211.300z" />
      <path className="w-garis" d="M150 226h44M214 230h60M296 226h40M360 230h64M452 226h36" />
    </>
  );
}

/** Kado kecil; (x, y) = tengah bawah. */
function Kado({ x, y, l = 20, t = 16, kotak = "w-putih", pita = "w-aksen" }: { x: number; y: number; l?: number; t?: number; kotak?: string; pita?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className={pita} d="M0 0c-3-10-11-13-14-9-3 5 5 9 14 9zM0 0c3-10 11-13 14-9 3 5-5 9-14 9z" transform={`translate(0 ${-t}) scale(${l / 30})`} />
      <rect className={kotak} x={-l / 2} y={-t} width={l} height={t} rx="1" /><rect className={pita} x={-l / 10} y={-t} width={l / 5} height={t} />
    </g>
  );
}

/** Balon udara membawa kado; (x, y) = tengah balon. */
function BalonUdara({ x, y, s = 1, warna = "w-aksen", kado = "w-putih", pita = "w-aksen" }: { x: number; y: number; s?: number; warna?: string; kado?: string; pita?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path className="w-tali" d="M-11 54l3 20M11 54l-3 20" />
      <path className={warna} d="M-44 0a44 44 0 0 1 88 0c0 26-26 40-32 56h-24c-6-16-32-30-32-56z" />
      <path className="w-putih" d="M-27 0a27 44 0 0 1 54 0c0 26-16 40-19 56h-16c-3-16-19-30-19-56z" />
      <path className={warna} d="M-10 0a10 44 0 0 1 20 0c0 26-5 40-6 56h-8c-1-16-6-30-6-56z" />
      <rect className="w-gelap" x="-13" y="54" width="26" height="5" rx="2" />
      <Kado x={0} y={92} l={24} t={18} kotak={kado} pita={pita} />
    </g>
  );
}

/** Kincir angin pesisir; (x, y) = tengah bawah menara. */
function Kincir({ x, y, s = 1, putar = 0 }: { x: number; y: number; s?: number; putar?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path className="w-putih" d="M-20 0l4-58h32l4 58z" /><path className="w-teduh" d="M10 0l-1-58h7l4 58z" />
      <path className="w-sedang" d="M-20-57l20-22 20 22z" /><path className="w-lengkung" d="M-6 0v-15a6 6 0 0 1 12 0V0z" />
      <g transform={`translate(-3 -56) rotate(${putar})`}>
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i} transform={`rotate(${i * 45})`}>{i % 2 ? null : <path className="w-aksen" d="M0-9v-23l11 4z" />}<path className="w-jari" d="M0 0v-33" /></g>
        ))}
        <circle className="w-gelap" r="3.6" />
      </g>
    </g>
  );
}

/** Promo: pesisir berkincir, balon udara dan perahu membawa kado. Sekeluarga dengan gambar Beranda tema Aegean. */
function PesisirKado() {
  const pintu = (x: number, y: number, l: number, t: number, warna: string) => <path className={warna} d={`M${x} ${y}v${-t + l / 2}a${l / 2} ${l / 2} 0 0 1 ${l} 0v${t - l / 2}z`} />;
  const rumah = (x: number, y: number, l: number) => <><rect className="w-putih" x={x} y={y} width={l} height={240 - y} /><rect className="w-teduh" x={x + l - 9} y={y} width="9" height={240 - y} /></>;
  const bunga = (x: number, y: number) => <g className="w-aksen"><circle cx={x} cy={y} r="7" /><circle cx={x + 9} cy={y - 5} r="7.5" /><circle cx={x + 18} cy={y} r="6" /><circle cx={x - 7} cy={y + 5} r="4.5" /></g>;
  return (
    <>
      <circle className="w-surya" cx="452" cy="82" r="42" />
      <Awan x={208} y={18} s={0.8} /><Awan x={628} y={6} s={0.75} /><Awan x={392} y={16} s={0.55} />
      <path className="w-teduh" transform="translate(462 74) scale(.75)" d="M8 36h64a8 8 0 0 0 0-16h-7a15 15 0 0 0-28-6 11 11 0 0 0-20 6H8a8 8 0 0 0 0 16z" />
      <path className="w-burung" d="M512 36q6-7 11 0q5-7 11 0M542 22q5-6 9 0q4-6 9 0" />
      {/* laut */}
      <path className="w-tanah" d="M90 240c40-30 96-40 160-40h470v40z" />
      <path className="w-garis" d="M176 227h32M226 213h22M352 212h24M350 231h34M262 234h18" />
      {/* bukit */}
      <path className="w-pasir" d="M386 240c10-32 32-46 62-52 32-7 46-30 84-38 46-10 84-26 126-26h62v116z" />
      <Cemara x={468} y={196} t={46} /><Cemara x={482} y={197} t={32} />
      <Kincir x={538} y={186} s={0.92} putar={12} /><Kincir x={614} y={166} s={1.04} putar={30} /><Kincir x={688} y={146} s={0.92} putar={4} />
      {/* rumah */}
      {rumah(566, 176, 58)}<path className="w-sedang" d="M571 176a24 24 0 0 1 48 0z" /><rect className="w-sedang" x="593.5" y="143" width="3" height="11" />
      {pintu(577, 206, 11, 20, "w-sedang")}{pintu(596, 206, 11, 20, "w-sedang")}
      {rumah(644, 162, 90)}{pintu(656, 190, 11, 18, "w-sedang")}{pintu(676, 190, 11, 18, "w-sedang")}{pintu(696, 190, 11, 18, "w-sedang")}
      {rumah(492, 198, 80)}{pintu(504, 240, 15, 30, "w-aksen")}{pintu(530, 224, 11, 16, "w-sedang")}{pintu(547, 224, 11, 16, "w-sedang")}
      {rumah(572, 210, 84)}{pintu(604, 240, 17, 24, "w-lengkung")}<rect className="w-sedang" x="584" y="219" width="11" height="11" rx="1" /><rect className="w-sedang" x="630" y="219" width="11" height="11" rx="1" />
      {rumah(656, 202, 80)}{pintu(672, 240, 16, 28, "w-aksen")}{pintu(696, 226, 11, 15, "w-sedang")}
      <rect className="w-teduh" x="488" y="194" width="88" height="6" /><rect className="w-teduh" x="568" y="206" width="90" height="6" /><rect className="w-teduh" x="652" y="198" width="68" height="6" />
      {bunga(556, 202)}{bunga(640, 208)}{bunga(500, 192)}
      {/* perahu kado */}
      <Kado x={296} y={208} l={22} t={20} /><Kado x={318} y={208} l={18} t={14} kotak="w-aksen" pita="w-putih" />
      <path className="w-putih" d="M272 206h68l-11 16h-46z" /><path className="w-aksen" d="M274.8 210h62.4l-2.7 4h-57z" />
      {/* balon udara */}
      <BalonUdara x={338} y={64} s={0.98} />
      <BalonUdara x={196} y={104} s={0.56} warna="w-sedang" kado="w-aksen" pita="w-putih" />
    </>
  );
}

const ISI = { chat: KotaChat, toko: JalanToko, stasiun: Stasiun, pelabuhan: Pelabuhan, promo: PesisirKado };

export default function PemandanganBanner({ jenis }: { jenis: keyof typeof ISI }) {
  const Isi = ISI[jenis];
  return (
    <svg className="tp-pandang" viewBox="0 0 720 240" aria-hidden="true" focusable="false">
      <Isi />
    </svg>
  );
}
