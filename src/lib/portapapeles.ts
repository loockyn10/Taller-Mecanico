/** Copia un texto al portapapeles. Devuelve false si el navegador no lo permitió (para pedir que se copie a mano). */
export async function copiar(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    // Navegadores sin portapapeles asíncrono o sin conexión segura: se selecciona un campo y se copia.
    const t = document.createElement('textarea');
    t.value = texto;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(t);
    }
  }
}
