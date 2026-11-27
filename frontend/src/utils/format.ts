import type { ColorMode } from '../types'

export function getTrendColors(colorMode: ColorMode) {
  if (colorMode === 'tw') {
    return {
      upHex: '#f6465d',
      downHex: '#0ecb81',
      upText: 'text-[#f6465d]',
      downText: 'text-[#0ecb81]',
      upBg: 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/30',
      downBg: 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/30',
      upSolid: 'bg-[#f6465d] text-white',
      downSolid: 'bg-[#0ecb81] text-slate-950',
      upVol: 'rgba(246, 70, 93, 0.45)',
      downVol: 'rgba(14, 203, 129, 0.45)',
    }
  }
  return {
    upHex: '#0ecb81',
    downHex: '#f6465d',
    upText: 'text-[#0ecb81]',
    downText: 'text-[#f6465d]',
    upBg: 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/30',
    downBg: 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/30',
    upSolid: 'bg-[#0ecb81] text-slate-950',
    downSolid: 'bg-[#f6465d] text-white',
    upVol: 'rgba(14, 203, 129, 0.45)',
    downVol: 'rgba(246, 70, 93, 0.45)',
  }
}

export function formatPrice(price: number | null | undefined, digits = 2): string {
  if (price === null || price === undefined || Number.isNaN(price)) return '--'
  return price.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function formatSigned(val: number | null | undefined, suffix = '', digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '--'
  const sign = val > 0 ? '+' : ''
  return `${sign}${val.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${suffix}`
}

export function formatSignedInt(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '--'
  const sign = val > 0 ? '+' : ''
  return `${sign}${Math.round(val).toLocaleString('en-US')}`
}

export function formatLots(lots: number | null | undefined): string {
  if (lots === null || lots === undefined || Number.isNaN(lots)) return '--'
  if (lots >= 10000) return `${(lots / 10000).toFixed(2)}萬`
  return Math.round(lots).toLocaleString('en-US')
}
