/** Ketikan admin yang berarti "jalankan kartu usulan". Harus seluruh pesan, supaya "iya tapi ..." tidak terkirim. */
export const isSetuju = (text: string) => /^\s*(gas+|acc|oke? ?acc|iya|ya|kirim|jalankan)( (bro+|aja))?[\s.!]*$/i.test(text);
