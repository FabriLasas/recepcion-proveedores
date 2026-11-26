import { Injectable, inject } from '@angular/core';
import { Camera } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { ColaService } from '../core/cola.service';
import { ErrorApp } from '../core/errores';
import { CALIDAD_JPEG, tamanoReducido } from '../core/recepcion.logica';

export interface FotoGuardada {
  /** Ruta en el teléfono (`Directory.Data`): va en `foto_local` del cambio. */
  ruta: string;
  /** URL para mostrar la miniatura (hay que soltarla con `URL.revokeObjectURL`). */
  vista: string;
}

/**
 * Foto de un problema: cámara de Android (`@capacitor/camera`) o, fuera del teléfono (preview web), un
 * `<input type="file">`. La foto se achica a 1600 px / JPEG 0,8 y se guarda en el teléfono con
 * `ColaService.guardarArchivo`; el cambio de la cola la sube después.
 */
@Injectable({ providedIn: 'root' })
export class FotoService {
  private readonly cola = inject(ColaService);

  /** Saca (o elige) una foto. Devuelve null si el usuario cancela. */
  async tomar(): Promise<FotoGuardada | null> {
    const original = Capacitor.isNativePlatform() ? await this.sacarConCamara() : await this.elegirArchivo();
    if (!original) return null;
    return this.guardar(original);
  }

  /** Guarda un blob ya hecho (p. ej. la foto que ya estaba subida, para conservarla al editar). */
  async guardar(imagen: Blob): Promise<FotoGuardada> {
    let comprimida: Blob;
    try {
      comprimida = await comprimir(imagen);
    } catch (e) {
      throw new ErrorApp('desconocido', 'No se pudo preparar la foto. Probá con otra.', String(e));
    }
    try {
      const ruta = await this.cola.guardarArchivo(comprimida);
      return { ruta, vista: URL.createObjectURL(comprimida) };
    } catch (e) {
      throw new ErrorApp('desconocido', 'No se pudo guardar la foto en el teléfono (¿falta espacio?).', String(e));
    }
  }

  /** Miniatura de una foto que está guardada en el teléfono (para editar un problema que todavía no se subió). */
  async vistaDe(ruta: string): Promise<string | null> {
    try {
      const { data } = await Filesystem.readFile({ path: ruta, directory: Directory.Data });
      const blob = typeof data === 'string' ? base64ABlob(data) : data;
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }

  /** Borra una foto que se sacó y al final no se usó. */
  async descartar(ruta: string): Promise<void> {
    await Filesystem.deleteFile({ path: ruta, directory: Directory.Data }).catch(() => undefined);
  }

  private async sacarConCamara(): Promise<Blob | null> {
    try {
      const r = await Camera.takePhoto({ quality: 90, correctOrientation: true, saveToGallery: false });
      if (!r.webPath) throw new Error('sin webPath');
      return await (await fetch(r.webPath)).blob();
    } catch (e) {
      if (/cancel/i.test(String((e as { message?: string })?.message ?? e))) return null;
      throw new ErrorApp('desconocido', 'No se pudo abrir la cámara. Revisá que la app tenga permiso.', String(e));
    }
  }

  private elegirArchivo(): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.setAttribute('capture', 'environment');
      input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
      input.addEventListener('cancel', () => resolve(null), { once: true });
      input.click();
    });
  }
}

/** Achica y pasa a JPEG (lado mayor ≤ 1600 px, calidad 0,8). También la usan las páginas de la factura. */
export async function comprimir(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const { ancho, alto } = tamanoReducido(bitmap.width, bitmap.height);
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho;
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d');
    if (!ctx) throw new Error('sin canvas');
    ctx.fillStyle = '#fff'; // por si la imagen tiene transparencia (JPEG no la tiene)
    ctx.fillRect(0, 0, ancho, alto);
    ctx.drawImage(bitmap, 0, 0, ancho, alto);
    return await new Promise<Blob>((resolve, reject) =>
      lienzo.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', CALIDAD_JPEG)
    );
  } finally {
    bitmap.close();
  }
}

function base64ABlob(base64: string): Blob {
  const binario = atob(base64);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}
