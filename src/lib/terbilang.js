// Angka -> kata dalam Bahasa Indonesia, mis. 155000000 -> "Seratus Lima Puluh Lima Juta"
const SATUAN = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas']

function kata(n) {
  n = Math.floor(n)
  if (n < 12) return SATUAN[n]
  if (n < 20) return kata(n - 10) + ' Belas'
  if (n < 100) return kata(n / 10) + ' Puluh' + (n % 10 ? ' ' + kata(n % 10) : '')
  if (n < 200) return 'Seratus' + (n - 100 ? ' ' + kata(n - 100) : '')
  if (n < 1000) return kata(n / 100) + ' Ratus' + (n % 100 ? ' ' + kata(n % 100) : '')
  if (n < 2000) return 'Seribu' + (n - 1000 ? ' ' + kata(n - 1000) : '')
  const units = [[1e12, 'Triliun'], [1e9, 'Miliar'], [1e6, 'Juta'], [1e3, 'Ribu']]
  for (const [v, name] of units) {
    if (n >= v) {
      const head = Math.floor(n / v), rest = n % v
      return kata(head) + ' ' + name + (rest ? ' ' + kata(rest) : '')
    }
  }
  return ''
}

export function terbilang(n) {
  const x = Math.round(Number(n || 0))
  if (x === 0) return 'Nol Rupiah'
  return (x < 0 ? 'Minus ' : '') + kata(Math.abs(x)) + ' Rupiah'
}
