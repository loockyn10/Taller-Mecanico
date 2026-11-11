// Acciones para un mensaje armado por el sistema: abrir WhatsApp con el texto precargado (la persona lo revisa y lo envía ella; nada se envía
// solo ni queda marcado como enviado) y copiar exactamente el mismo texto. Sin teléfono no se abre la conversación: se avisa y se puede copiar.
import { useState } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { whatsapp } from '@/lib/format';
import { copiar } from '@/lib/portapapeles';
import { Boton, useToast } from '@/components/ui';

export function AccionesMensajeWhatsApp({
  telefono, texto, etiqueta = 'Enviar WhatsApp', variante, tam, avisoSinTelefono,
}: { telefono?: string | null; texto: string; etiqueta?: string; variante?: 'primario'; tam?: 'sm'; avisoSinTelefono?: string }) {
  const toast = useToast();
  const [ver, setVer] = useState(false);
  const href = whatsapp(telefono, texto);
  const copiarMensaje = async () => {
    if (await copiar(texto)) toast.ok('Mensaje copiado');
    else {
      setVer(true);
      toast.error(new Error('No se pudo copiar solo: seleccioná el texto del mensaje y copialo a mano'));
    }
  };
  const boton = <Boton tam={tam} variante={variante} disabled={!href} icono={<MessageCircle className="size-4" />} title={href ? 'Abre WhatsApp con el mensaje: revisalo y envialo vos' : undefined}>{etiqueta}</Boton>;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap gap-2">
        {href ? <a href={href} target="_blank" rel="noreferrer noopener">{boton}</a> : boton}
        <Boton tam={tam} icono={<Copy className="size-4" />} onClick={copiarMensaje}>Copiar mensaje</Boton>
      </div>
      {!href && <p className="text-xs text-amber-800">{avisoSinTelefono ?? 'El cliente no tiene un teléfono registrado: no se puede abrir la conversación de WhatsApp. Copiá el mensaje y envialo a mano.'}</p>}
      <details open={ver} onToggle={(e) => setVer(e.currentTarget.open)} className="text-sm">
        <summary className="cursor-pointer text-xs font-medium text-tenue">Ver el mensaje</summary>
        <pre className="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-ctl border border-borde bg-white p-2.5 font-sans text-sm">{texto}</pre>
      </details>
    </div>
  );
}
