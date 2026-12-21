// Enlaces de WhatsApp con el texto precargado (la persona lo revisa y lo envía ella).
// Se apunta directamente a api.whatsapp.com/send y NO a wa.me: el redireccionamiento de wa.me reemplaza los caracteres de cuatro bytes
// (los emojis 🔧 👋 🚗 …) por «�» antes de llegar a WhatsApp. Tildes, ñ y «$» sobrevivían, por eso sólo se rompían los emojis.
const BASE = 'https://api.whatsapp.com/send';

/** Asume números argentinos si no tienen código de país. `null` sin un teléfono utilizable. */
export function enlaceWhatsApp(telefono: string | null | undefined, texto: string): string | null {
  if (!telefono) return null;
  let d = telefono.replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = d.slice(1);
  if (!d.startsWith('54')) d = `549${d}`;
  return `${BASE}?phone=${d}&text=${encodeURIComponent(texto)}`;
}

/** Sin teléfono: WhatsApp pide elegir el contacto. */
export const enlaceWhatsAppSinContacto = (texto: string): string => `${BASE}?text=${encodeURIComponent(texto)}`;

/**
 * Largo máximo de dirección con el que se precarga un mensaje. Por encima, algunos navegadores y la aplicación de WhatsApp pueden cortarlo:
 * en ese caso se copia el texto completo y se abre la conversación vacía (nunca se recorta el mensaje).
 */
export const LARGO_MAXIMO_ENLACE = 8000;
