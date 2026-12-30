export const assets = {
  logo: '/web-v3/marca.webp',
  hero: '/web-v3/teclado-dell-latitude.webp',
  maintenance: '/web-v3/mantenimiento.webp',
}

export const profiles = {
  instagram: 'https://www.instagram.com/charly.techlab',
  facebook: 'https://www.facebook.com/share/1CLJKSdViA/',
  tiktok: 'https://www.tiktok.com/@charly.techlab',
  google: 'https://share.google/RWGdldABZsrH95vyL',
  reviews: 'https://g.page/r/CdaCcqmtiIHBEBM/review',
}

export const maintenanceReel = [
  { brand: 'instagram', label: 'Instagram', url: 'https://www.instagram.com/reel/DhMAC9ml1LS/' },
  { brand: 'facebook', label: 'Facebook', url: 'https://www.facebook.com/reel/2472042836896383/' },
  { brand: 'tiktok', label: 'TikTok', url: 'https://www.tiktok.com/@charly.techlab/video/7721520071264324882' },
] as const

export const WhatsApp = 'https://wa.me/50670134952'

export function whatsappLink(message: string) {
  return WhatsApp + '?text=' + encodeURIComponent(message)
}

export const WA_GENERAL = whatsappLink('Hola, vengo de la web de Charly Tech Lab.')
export const WA_EQUIPO = whatsappLink('Hola, me gustaría recibir orientación para elegir un equipo reacondicionado.')
export const WA_LAPTOP = whatsappLink('Hola, quisiera consultar las laptops reacondicionadas disponibles.')
export const WA_COMPUTADORA = whatsappLink('Hola, quisiera consultar las computadoras reacondicionadas disponibles.')
export const WA_SERVICIO = whatsappLink('Hola, quisiera consultar por un servicio técnico para mi computadora.')
